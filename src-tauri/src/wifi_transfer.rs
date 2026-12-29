use crate::wifi_transfer_core::{private_address, Claim, Job, Session};
use serde::Serialize;
use std::{
    net::{IpAddr, UdpSocket},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::Manager;
use tauri_plugin_fs::FsExt;
#[derive(Default)]
pub struct WifiTransferState(pub Mutex<Option<Arc<Session>>>, pub AtomicBool);
struct Starting<'a>(&'a AtomicBool);
impl Drop for Starting<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    session_id: String,
    addresses: Vec<String>,
    code: String,
    max_file_bytes: u64,
    expires_minutes: u32,
}
fn session(state: &WifiTransferState, id: &str) -> Result<Arc<Session>, String> {
    state
        .0
        .lock()
        .unwrap()
        .as_ref()
        .filter(|s| s.id == id)
        .cloned()
        .ok_or_else(|| "传书会话已结束".into())
}
#[tauri::command]
pub async fn wifi_transfer_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, WifiTransferState>,
    addresses: Vec<String>,
    free_bytes: Option<u64>,
) -> Result<Info, String> {
    if state.1.swap(true, Ordering::SeqCst) {
        return Err("传书服务正在启动，请稍后重试".into());
    }
    let _starting = Starting(&state.1);
    if state.0.lock().unwrap().is_some() {
        return Err("请先关闭已有传书会话".into());
    }
    let mut ips: Vec<IpAddr> = addresses
        .iter()
        .filter_map(|s| s.parse().ok())
        .filter(|ip| private_address(*ip) && !ip.is_loopback())
        .collect();
    if ips.is_empty() {
        if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
            if socket.connect("1.1.1.1:80").is_ok() {
                if let Ok(addr) = socket.local_addr() {
                    if private_address(addr.ip()) && !addr.ip().is_loopback() {
                        ips.push(addr.ip());
                    }
                }
            }
        }
    }
    ips.sort();
    ips.dedup();
    if ips.is_empty() {
        return Err("未获取到局域网地址，请连接 Wi-Fi 后重试".into());
    }
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("wifi-transfer");
    // This root contains only receiver temporary sessions; never library files.
    if root.exists() {
        tokio::fs::remove_dir_all(&root)
            .await
            .map_err(|e| e.to_string())?;
    }
    let server = Session::start(root, free_bytes).await?;
    let info = Info {
        session_id: server.id.clone(),
        addresses: ips
            .iter()
            .map(|ip| format!("http://{ip}:{}", server.port))
            .collect(),
        code: server.code.clone(),
        max_file_bytes: 512 * 1024 * 1024,
        expires_minutes: 30,
    };
    let mut slot = state.0.lock().unwrap();
    if slot.is_some() {
        server.stop();
        return Err("传书已开启".into());
    }
    *slot = Some(server);
    Ok(info)
}
#[tauri::command]
pub fn wifi_transfer_poll(
    state: tauri::State<'_, WifiTransferState>,
    session_id: String,
) -> Result<Vec<Job>, String> {
    let s = session(&state, &session_id)?;
    if s.is_closed() {
        return Err("传书服务已关闭或已到期，请重新开启".into());
    }
    Ok(s.jobs())
}
#[tauri::command]
pub async fn wifi_transfer_claim(
    app: tauri::AppHandle,
    state: tauri::State<'_, WifiTransferState>,
    session_id: String,
) -> Result<Vec<Claim>, String> {
    let receiver = session(&state, &session_id)?;
    let claims = receiver.claim();
    for claim in &claims {
        if let Err(error) = app.fs_scope().allow_file(&claim.path) {
            receiver
                .finish(&claim.id, "failed", "无法授权接收文件")
                .await?;
            return Err(error.to_string());
        }
    }
    Ok(claims)
}
#[tauri::command]
pub async fn wifi_transfer_finish(
    app: tauri::AppHandle,
    state: tauri::State<'_, WifiTransferState>,
    session_id: String,
    id: String,
    status: String,
    message: String,
) -> Result<(), String> {
    let receiver = session(&state, &session_id)?;
    let path = receiver
        .jobs()
        .into_iter()
        .find(|job| job.id == id)
        .map(|job| job.path);
    receiver.finish(&id, &status, &message).await?;
    if let Some(path) = path {
        let _ = app.fs_scope().forbid_file(path);
    }
    Ok(())
}
#[tauri::command]
pub fn wifi_transfer_stop(
    state: tauri::State<'_, WifiTransferState>,
    session_id: String,
) -> Result<(), String> {
    session(&state, &session_id)?.stop();
    Ok(())
}
#[tauri::command]
pub async fn wifi_transfer_cleanup(
    state: tauri::State<'_, WifiTransferState>,
    session_id: String,
) -> Result<(), String> {
    let s = session(&state, &session_id)?;
    s.cleanup().await?;
    let mut slot = state.0.lock().unwrap();
    if slot.as_ref().is_some_and(|s| s.id == session_id) {
        *slot = None;
    }
    Ok(())
}
