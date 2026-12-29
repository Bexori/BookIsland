use bookisland_wifi_tests::Session;
use std::io::{BufRead, Write};
#[tokio::main]
async fn main() {
    let root = std::env::args().nth(1).expect("temporary test root");
    let s = Session::start(root.into(), Some(1024 * 1024 * 1024))
        .await
        .unwrap();
    println!(
        "{}",
        serde_json::json!({"request":0,"result":{"sessionId":s.id,"port":s.port,"code":s.code}})
    );
    std::io::stdout().flush().unwrap();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let req: serde_json::Value = serde_json::from_str(&line).unwrap();
        let result = match req["cmd"].as_str().unwrap_or("") {
            "claim" => serde_json::to_value(s.claim()).unwrap(),
            "jobs" => serde_json::to_value(s.jobs()).unwrap(),
            "finish" => match s
                .finish(
                    req["id"].as_str().unwrap(),
                    req["status"].as_str().unwrap(),
                    req["message"].as_str().unwrap_or(""),
                )
                .await
            {
                Ok(()) => serde_json::json!(true),
                Err(e) => serde_json::json!({"error":e}),
            },
            "stop" => {
                s.stop();
                serde_json::json!(true)
            }
            "cleanup" => match s.cleanup().await {
                Ok(()) => serde_json::json!(true),
                Err(e) => serde_json::json!({"error":e}),
            },
            _ => serde_json::json!(null),
        };
        println!(
            "{}",
            serde_json::json!({"request":req["request"],"result":result})
        );
        std::io::stdout().flush().unwrap();
    }
    s.stop();
    let _ = s.cleanup().await;
}
