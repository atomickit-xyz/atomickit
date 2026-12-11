//! Tiny JSON-RPC mock server for tests: one thread, `Connection: close`, scripted replies.
#![allow(dead_code)]

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

pub enum Reply {
    Result(Value),
    Error(i64, &'static str),
    Http(u16),
}

pub struct MockRpc {
    pub url: String,
    pub calls: Arc<Mutex<Vec<(String, Value)>>>,
}

impl MockRpc {
    pub fn methods(&self) -> Vec<String> {
        self.calls.lock().unwrap().iter().map(|(m, _)| m.clone()).collect()
    }
    pub fn count(&self, method: &str) -> usize {
        self.methods().iter().filter(|m| *m == method).count()
    }
    pub fn params(&self, method: &str) -> Vec<Value> {
        self.calls.lock().unwrap().iter().filter(|(m, _)| m == method).map(|(_, p)| p.clone()).collect()
    }
}

pub fn start(handler: impl Fn(&str, &Value) -> Reply + Send + Sync + 'static) -> MockRpc {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let calls = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&calls);
    let handler = Arc::new(handler);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut len = 0usize;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    len = v.trim().parse().unwrap_or(0);
                }
            }
            let mut body = vec![0u8; len];
            if reader.read_exact(&mut body).is_err() {
                continue;
            }
            let req: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
            let method = req["method"].as_str().unwrap_or("").to_string();
            let params = req["params"].clone();
            log.lock().unwrap().push((method.clone(), params.clone()));
            let (status, out) = match handler(&method, &params) {
                Reply::Result(r) => (200, json!({ "jsonrpc": "2.0", "id": req["id"], "result": r }).to_string()),
                Reply::Error(code, msg) => (
                    200,
                    json!({ "jsonrpc": "2.0", "id": req["id"], "error": { "code": code, "message": msg } }).to_string(),
                ),
                Reply::Http(s) => (s, "nope".to_string()),
            };
            let _ = write!(
                stream,
                "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{out}",
                out.len()
            );
        }
    });
    MockRpc { url, calls }
}
