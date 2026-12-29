//! Temporary, authenticated, upload-only LAN receiver. No filesystem paths come from HTTP clients.
use base64::Engine;
use http_body_util::{BodyExt, Full};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{
    body::{Bytes, Incoming},
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    convert::Infallible,
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::{
    io::AsyncWriteExt,
    net::TcpListener,
    sync::{watch, Semaphore},
    task::JoinSet,
};
use uuid::Uuid;
const MAX_FILE: u64 = 512 * 1024 * 1024;
const MAX_JOBS: usize = 200;
const TTL: u64 = 30 * 60;
type Reply = Response<Full<Bytes>>;
#[derive(Clone, Serialize)]
pub struct Job {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub status: String,
    pub message: String,
    pub sha256: String,
    #[serde(skip_serializing)]
    pub path: PathBuf,
}
#[derive(Clone, Serialize)]
pub struct Claim {
    pub id: String,
    pub name: String,
    pub path: String,
    pub sha256: String,
}
pub struct Session {
    pub id: String,
    pub port: u16,
    pub code: String,
    pub dir: PathBuf,
    token: String,
    closed: AtomicBool,
    stop: watch::Sender<bool>,
    network_done: watch::Sender<bool>,
    jobs: Mutex<BTreeMap<String, Job>>,
    budget: AtomicU64,
    attempts: Mutex<(Instant, usize)>,
    uploads: Semaphore,
    started: Instant,
}
fn reply(status: StatusCode, value: serde_json::Value) -> Reply {
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(Full::new(Bytes::from(value.to_string())))
        .unwrap()
}
fn error(status: StatusCode, message: &str) -> Reply {
    reply(status, serde_json::json!({"error":message}))
}
pub fn private_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_loopback() || v.is_link_local(),
        _ => false,
    }
}
fn valid_name(name: &str) -> bool {
    if name.is_empty()
        || name.len() > 1024
        || name
            .chars()
            .any(|c| c.is_control() || c == '/' || c == '\\')
    {
        return false;
    }
    let lower = name.to_lowercase();
    [
        ".epub",
        ".txt",
        ".pdf",
        ".mobi",
        ".azw",
        ".azw3",
        ".fb2",
        ".fbz",
        ".fb2.zip",
        ".cbz",
        ".cbr",
        ".djvu",
        ".djv",
        ".html",
        ".htm",
        ".xhtml",
        ".md",
        ".markdown",
    ]
    .iter()
    .any(|e| lower.ends_with(e))
}
// Never early-return based on matching secret bytes.
fn secret_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.bytes().zip(b.bytes()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}
impl Session {
    pub async fn start(root: PathBuf, free_bytes: Option<u64>) -> Result<Arc<Self>, String> {
        let budget = free_bytes
            .map(|n| n.saturating_sub(64 * 1024 * 1024) / 2)
            .unwrap_or(512 * 1024 * 1024)
            .min(2 * 1024 * 1024 * 1024);
        if budget < 1024 * 1024 {
            return Err("手机可用存储空间不足，请先清理空间".into());
        }
        let listener = TcpListener::bind((std::net::Ipv4Addr::UNSPECIFIED, 0))
            .await
            .map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let id = Uuid::new_v4().to_string();
        let dir = root.join(&id);
        tokio::fs::create_dir_all(&root)
            .await
            .map_err(|e| e.to_string())?;
        tokio::fs::create_dir(&dir)
            .await
            .map_err(|e| e.to_string())?;
        let (stop, mut stopping) = watch::channel(false);
        let (network_done, _) = watch::channel(false);
        let session = Arc::new(Self {
            id,
            port,
            code: format!("{:06}", Uuid::new_v4().as_u128() % 1_000_000),
            token: format!("{}{}", Uuid::new_v4(), Uuid::new_v4()),
            dir,
            closed: AtomicBool::new(false),
            stop,
            network_done,
            jobs: Mutex::new(BTreeMap::new()),
            budget: AtomicU64::new(budget),
            attempts: Mutex::new((Instant::now(), 0)),
            uploads: Semaphore::new(1),
            started: Instant::now(),
        });
        let owner = session.clone();
        tokio::spawn(async move {
            let mut children = JoinSet::new();
            let slots = Arc::new(Semaphore::new(12));
            let expiry = tokio::time::sleep(Duration::from_secs(TTL));
            tokio::pin!(expiry);
            loop {
                tokio::select! {
                    _ = stopping.changed() => break,
                    _ = &mut expiry => break,
                    Some(_) = children.join_next(), if !children.is_empty() => {},
                    next=listener.accept() => {
                        let Ok((stream,peer))=next else { break; };
                        if !private_address(peer.ip()) { continue; }
                        let Ok(permit)=slots.clone().try_acquire_owned() else {continue;};
                        let state=owner.clone();
                        children.spawn(async move {
                            let _permit=permit;
                            let service=service_fn(move |req| {let state=state.clone();async move {Ok::<_,Infallible>(state.handle(req).await)}});
                            let mut http=http1::Builder::new();http.keep_alive(false).max_headers(24).max_buf_size(32768).timer(TokioTimer::new()).header_read_timeout(Duration::from_secs(10));
                            let _=tokio::time::timeout(Duration::from_secs(600),http.serve_connection(TokioIo::new(stream),service)).await;
                        });
                    }
                }
            }
            owner.closed.store(true, Ordering::SeqCst);
            children.abort_all();
            while children.join_next().await.is_some() {}
            owner.network_done.send_replace(true);
        });
        Ok(session)
    }
    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst) || self.started.elapsed().as_secs() >= TTL
    }
    pub fn stop(&self) {
        self.closed.store(true, Ordering::SeqCst);
        let _ = self.stop.send(true);
    }
    pub fn jobs(&self) -> Vec<Job> {
        self.jobs.lock().unwrap().values().cloned().collect()
    }
    pub fn claim(&self) -> Vec<Claim> {
        if self.is_closed() {
            return vec![];
        }
        let mut jobs = self.jobs.lock().unwrap();
        let mut claims = vec![];
        // One book at a time prevents parse/import memory spikes on the phone.
        if let Some(job) = jobs.values_mut().find(|j| j.status == "queued") {
            job.status = "importing".into();
            claims.push(Claim {
                id: job.id.clone(),
                name: job.name.clone(),
                path: job.path.to_string_lossy().into_owned(),
                sha256: job.sha256.clone(),
            });
        }
        claims
    }
    pub async fn finish(&self, id: &str, status: &str, message: &str) -> Result<(), String> {
        if !["done", "duplicate", "failed"].contains(&status) {
            return Err("Invalid result".into());
        }
        let path = {
            let mut jobs = self.jobs.lock().unwrap();
            let job = jobs.get_mut(id).ok_or("Unknown upload")?;
            if job.status == status {
                return Ok(());
            }
            if job.status != "importing" {
                return Err("Upload is not being imported".into());
            }
            job.status = status.into();
            job.message = message.chars().take(300).collect();
            job.path.clone()
        };
        let _ = tokio::fs::remove_file(path).await;
        Ok(())
    }
    pub async fn cleanup(&self) -> Result<(), String> {
        if !self.is_closed() {
            return Err("Stop transfer before cleanup".into());
        }
        if self
            .jobs
            .lock()
            .unwrap()
            .values()
            .any(|j| j.status == "importing")
        {
            return Err("Import is still running".into());
        }
        let mut done = self.network_done.subscribe();
        let _ = done.wait_for(|done| *done).await;
        tokio::fs::remove_dir_all(&self.dir)
            .await
            .or_else(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    Ok(())
                } else {
                    Err(e)
                }
            })
            .map_err(|e| e.to_string())
    }
    async fn handle(self: Arc<Self>, mut req: Request<Incoming>) -> Reply {
        if self.is_closed() {
            return error(StatusCode::GONE, "手机已关闭传书，请重新开启并连接");
        }
        // Only literal local IP hosts are accepted. Cross-origin requests and DNS rebinding are rejected.
        let host = req
            .headers()
            .get("host")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if !host
            .parse::<SocketAddr>()
            .is_ok_and(|v| private_address(v.ip()) && v.port() == self.port)
        {
            return error(StatusCode::FORBIDDEN, "Invalid host");
        }
        if req
            .headers()
            .get("origin")
            .is_some_and(|o| o.to_str().ok() != Some(format!("http://{host}").as_str()))
        {
            return error(StatusCode::FORBIDDEN, "Cross-origin access denied");
        }
        let path = req.uri().path().to_owned();
        if req.method() == Method::GET && path == "/" {
            return Response::builder().header("Content-Type","text/html; charset=utf-8").header("Cache-Control","no-store").header("X-Frame-Options","DENY").header("Content-Security-Policy","default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
                .body(Full::new(Bytes::from_static(include_bytes!("../resources/wifi-transfer/index.html")))).unwrap();
        }
        if req.method() == Method::POST && path == "/api/pair" {
            {
                let mut attempts = self.attempts.lock().unwrap();
                if attempts.0.elapsed() > Duration::from_secs(60) {
                    *attempts = (Instant::now(), 0);
                }
                if attempts.1 >= 10 {
                    return error(StatusCode::TOO_MANY_REQUESTS, "尝试过多，请一分钟后再试");
                }
                attempts.1 += 1;
            }
            if req
                .headers()
                .get("content-length")
                .and_then(|v| v.to_str().ok())
                != Some("6")
            {
                return error(StatusCode::BAD_REQUEST, "请输入六位配对码");
            }
            let body = match tokio::time::timeout(Duration::from_secs(5), req.body_mut().collect())
                .await
            {
                Ok(Ok(b)) => b.to_bytes(),
                _ => return error(StatusCode::BAD_REQUEST, "配对请求超时"),
            };
            if !secret_eq(std::str::from_utf8(&body).unwrap_or(""), &self.code) {
                return error(StatusCode::UNAUTHORIZED, "配对码不正确");
            }
            return reply(StatusCode::OK, serde_json::json!({"token":self.token}));
        }
        let auth = req
            .headers()
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .unwrap_or("");
        if !secret_eq(auth, &self.token) {
            return error(StatusCode::UNAUTHORIZED, "请重新输入手机上的配对码连接");
        }
        if let Some(id) = path.strip_prefix("/api/jobs/") {
            if req.method() == Method::GET {
                return match self.jobs.lock().unwrap().get(id) {
                    Some(job) => reply(StatusCode::OK, serde_json::to_value(job).unwrap()),
                    None => error(StatusCode::NOT_FOUND, "任务不存在"),
                };
            }
            if req.method() == Method::DELETE {
                let path = {
                    let mut jobs = self.jobs.lock().unwrap();
                    let Some(job) = jobs.get_mut(id) else {
                        return error(StatusCode::NOT_FOUND, "任务不存在");
                    };
                    if job.status != "queued" {
                        return error(StatusCode::CONFLICT, "手机已开始处理，请等待结果");
                    }
                    job.status = "cancelled".into();
                    job.path.clone()
                };
                let _ = tokio::fs::remove_file(path).await;
                return reply(StatusCode::OK, serde_json::json!({"cancelled":true}));
            }
        }
        if req.method() != Method::POST || path != "/api/upload" {
            return error(StatusCode::NOT_FOUND, "Not found");
        }
        let Ok(_permit) = self.uploads.try_acquire() else {
            return error(
                StatusCode::TOO_MANY_REQUESTS,
                "手机正在接收其他文件，请稍后重试",
            );
        };
        if self.jobs.lock().unwrap().len() >= MAX_JOBS {
            return error(
                StatusCode::TOO_MANY_REQUESTS,
                "本次传书已达 200 本，请关闭后重新开启",
            );
        }
        let name = req
            .headers()
            .get("x-file-name")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| base64::engine::general_purpose::STANDARD.decode(v).ok())
            .and_then(|v| String::from_utf8(v).ok())
            .unwrap_or_default();
        if !valid_name(&name) {
            return error(StatusCode::BAD_REQUEST, "不支持的书籍格式或文件名");
        }
        let size = req
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);
        if size == 0 || size > MAX_FILE {
            return error(StatusCode::PAYLOAD_TOO_LARGE, "文件为空或超过 512 MB");
        }
        if self
            .budget
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(size))
            .is_err()
        {
            return error(
                StatusCode::INSUFFICIENT_STORAGE,
                "手机空间不足或本次传书已达容量限制，请清理后重试",
            );
        }
        let id = Uuid::new_v4().to_string();
        let file_path = self.dir.join(format!("{id}.part"));
        let mut guard = PartialUpload {
            path: file_path.clone(),
            size,
            owner: self.clone(),
            committed: false,
        };
        let mut file = match tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&file_path)
            .await
        {
            Ok(f) => f,
            Err(_) => {
                return error(
                    StatusCode::INSUFFICIENT_STORAGE,
                    "无法创建文件，请检查存储空间",
                )
            }
        };
        let mut received = 0;
        let mut hash = Sha256::new();
        loop {
            let frame =
                match tokio::time::timeout(Duration::from_secs(30), req.body_mut().frame()).await {
                    Ok(Some(Ok(f))) => f,
                    Ok(None) => break,
                    _ => return error(StatusCode::BAD_REQUEST, "上传中断，请重试"),
                };
            if let Ok(bytes) = frame.into_data() {
                received += bytes.len() as u64;
                if received > size {
                    return error(StatusCode::PAYLOAD_TOO_LARGE, "文件长度异常");
                }
                if file.write_all(&bytes).await.is_err() {
                    return error(
                        StatusCode::INSUFFICIENT_STORAGE,
                        "写入失败，请检查手机存储空间",
                    );
                }
                hash.update(&bytes);
            }
        }
        if received != size {
            return error(StatusCode::BAD_REQUEST, "文件未完整接收，请重试");
        }
        if file.sync_all().await.is_err() {
            return error(
                StatusCode::INSUFFICIENT_STORAGE,
                "保存失败，请检查手机存储空间",
            );
        }
        drop(file);
        let job = Job {
            id: id.clone(),
            name,
            size,
            status: "queued".into(),
            message: String::new(),
            sha256: format!("{:x}", hash.finalize()),
            path: file_path,
        };
        self.jobs.lock().unwrap().insert(id.clone(), job);
        guard.committed = true;
        reply(StatusCode::CREATED, serde_json::json!({"id":id}))
    }
}
struct PartialUpload {
    path: PathBuf,
    size: u64,
    owner: Arc<Session>,
    committed: bool,
}
impl Drop for PartialUpload {
    fn drop(&mut self) {
        if !self.committed {
            let _ = std::fs::remove_file(&self.path);
            self.owner.budget.fetch_add(self.size, Ordering::SeqCst);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_cannot_escape_temp_directory() {
        assert!(valid_name("龙族.epub"));
        assert!(valid_name("book.fb2.zip"));
        for n in [
            "../book.epub",
            "C:\\book.epub",
            "a/b.txt",
            "test.exe",
            "a\0.txt",
        ] {
            assert!(!valid_name(n), "{n}");
        }
    }
    #[test]
    fn addresses_are_local_and_tokens_must_match() {
        assert!(private_address("192.168.1.2".parse().unwrap()));
        assert!(!private_address("8.8.8.8".parse().unwrap()));
        assert!(secret_eq("abc", "abc"));
        assert!(!secret_eq("abc", "abd"));
        assert!(!secret_eq("", "abc"));
    }
    async fn test_session() -> Arc<Session> {
        Session::start(
            std::env::temp_dir().join(format!("bookisland-wifi-test-{}", Uuid::new_v4())),
            Some(256 * 1024 * 1024),
        )
        .await
        .unwrap()
    }
    async fn http(
        s: &Session,
        method: &str,
        path: &str,
        headers: &str,
        body: &[u8],
    ) -> (u16, Vec<u8>) {
        use tokio::io::AsyncReadExt;
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", s.port))
            .await
            .unwrap();
        let head = format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Length: {}\r\n{headers}\r\n",
            s.port,
            body.len()
        );
        stream.write_all(head.as_bytes()).await.unwrap();
        stream.write_all(body).await.unwrap();
        let mut response = vec![];
        tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut response))
            .await
            .unwrap()
            .unwrap();
        let boundary = response.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let text = std::str::from_utf8(&response[..boundary]).unwrap();
        let status = text.split_whitespace().nth(1).unwrap().parse().unwrap();
        (status, response[boundary + 4..].to_vec())
    }
    async fn stop(s: &Session) {
        let parent = s.dir.parent().unwrap().to_owned();
        s.stop();
        s.cleanup().await.unwrap();
        let _ = tokio::fs::remove_dir(parent).await;
    }
    #[tokio::test]
    async fn actual_http_pair_upload_claim_finish_and_close() {
        let s = test_session().await;
        assert_eq!(http(&s, "GET", "/", "", b"").await.0, 200);
        assert_eq!(http(&s, "POST", "/api/upload", "", b"book").await.0, 401);
        assert_eq!(http(&s, "POST", "/api/pair", "", b"badbad").await.0, 401);
        let (code, body) = http(&s, "POST", "/api/pair", "", s.code.as_bytes()).await;
        assert_eq!(code, 200);
        let token = serde_json::from_slice::<serde_json::Value>(&body).unwrap()["token"]
            .as_str()
            .unwrap()
            .to_owned();
        let auth = format!("Authorization: Bearer {token}\r\n");
        let name = base64::engine::general_purpose::STANDARD.encode("龙族.txt");
        let data = "第一章\n这是传书测试正文。".as_bytes();
        let (code, body) = http(
            &s,
            "POST",
            "/api/upload",
            &format!("{auth}X-File-Name: {name}\r\n"),
            data,
        )
        .await;
        assert_eq!(code, 201);
        let id = serde_json::from_slice::<serde_json::Value>(&body).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let claims = s.claim();
        assert_eq!(claims.len(), 1);
        assert!(s.claim().is_empty());
        assert_eq!(tokio::fs::read(&claims[0].path).await.unwrap(), data);
        assert_eq!(claims[0].sha256, format!("{:x}", Sha256::digest(data)));
        let (_, body) = http(&s, "GET", &format!("/api/jobs/{id}"), &auth, b"").await;
        let state: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(state["status"], "importing");
        assert!(state.get("path").is_none());
        s.finish(&id, "done", "").await.unwrap();
        s.finish(&id, "done", "").await.unwrap();
        assert!(!std::path::Path::new(&claims[0].path).exists());
        stop(&s).await;
        assert!(s.is_closed());
        assert!(s.claim().is_empty());
        assert!(tokio::net::TcpStream::connect(("127.0.0.1", s.port))
            .await
            .is_err());
    }
    #[tokio::test]
    async fn invalid_formats_paths_cross_origin_and_bruteforce_are_rejected() {
        let s = test_session().await;
        let auth = format!("Authorization: Bearer {}\r\n", s.token);
        for name in ["../escape.epub", "bad.exe", "a/b.txt"] {
            let name = base64::engine::general_purpose::STANDARD.encode(name);
            assert_eq!(
                http(
                    &s,
                    "POST",
                    "/api/upload",
                    &format!("{auth}X-File-Name: {name}\r\n"),
                    b"abc"
                )
                .await
                .0,
                400
            );
        }
        assert_eq!(
            http(&s, "GET", "/", "Origin: http://evil.example\r\n", b"")
                .await
                .0,
            403
        );
        for _ in 0..10 {
            assert_eq!(http(&s, "POST", "/api/pair", "", b"wrong!").await.0, 401);
        }
        assert_eq!(
            http(&s, "POST", "/api/pair", "", s.code.as_bytes()).await.0,
            429
        );
        assert!(s.jobs().is_empty());
        stop(&s).await;
    }
    #[tokio::test]
    async fn interrupted_upload_is_removed_and_quota_returned() {
        let s = test_session().await;
        let budget = s.budget.load(Ordering::SeqCst);
        let name = base64::engine::general_purpose::STANDARD.encode("partial.txt");
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", s.port))
            .await
            .unwrap();
        let request=format!("POST /api/upload HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nX-File-Name: {name}\r\nContent-Length: 100000\r\n\r\nshort",s.port,s.token);
        stream.write_all(request.as_bytes()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(30)).await;
        drop(stream);
        for _ in 0..100 {
            if s.budget.load(Ordering::SeqCst) == budget
                && std::fs::read_dir(&s.dir).unwrap().count() == 0
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(s.budget.load(Ordering::SeqCst), budget);
        assert_eq!(std::fs::read_dir(&s.dir).unwrap().count(), 0);
        assert!(s.jobs().is_empty());
        stop(&s).await;
    }
    #[tokio::test]
    async fn queued_cancel_and_insufficient_storage_leave_no_files() {
        assert!(Session::start(
            std::env::temp_dir().join("unused-bookisland-test"),
            Some(1024)
        )
        .await
        .is_err());
        let s = test_session().await;
        let auth = format!("Authorization: Bearer {}\r\n", s.token);
        let name = base64::engine::general_purpose::STANDARD.encode("cancel.txt");
        let (_, body) = http(
            &s,
            "POST",
            "/api/upload",
            &format!("{auth}X-File-Name: {name}\r\n"),
            b"cancel me",
        )
        .await;
        let id = serde_json::from_slice::<serde_json::Value>(&body).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        assert_eq!(
            http(&s, "DELETE", &format!("/api/jobs/{id}"), &auth, b"")
                .await
                .0,
            200
        );
        assert!(s.claim().is_empty());
        assert_eq!(std::fs::read_dir(&s.dir).unwrap().count(), 0);
        stop(&s).await;
    }
}
