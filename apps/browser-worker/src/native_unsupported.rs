use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::time::Duration;

/// The execution image uses Linux Firefox; other hosts can still build the workspace.
pub struct Browser;
impl Browser {
    pub async fn call(&self, _op: &str, _args: Value, _timeout: Duration) -> Result<Value> {
        bail!("Native Messaging browser execution requires the Linux container")
    }
    pub fn generation(&self) -> &str {
        ""
    }
    pub fn connected(&self) -> bool {
        false
    }
    pub async fn close_context(&mut self) -> Result<()> {
        Ok(())
    }
    pub async fn shutdown(&self) {}
    pub async fn initialize_context(&self, _port: u16) -> Result<()> {
        bail!("Native Messaging browser execution requires the Linux container")
    }
}
#[derive(Default)]
pub struct SharedHost;
impl SharedHost {
    pub async fn start(&self) -> Result<()> {
        bail!("Native Messaging browser execution requires the Linux container")
    }
    pub async fn open(&self) -> Result<Browser> {
        bail!("Native Messaging browser execution requires the Linux container")
    }
    pub fn generation(&self) -> String {
        String::new()
    }
    pub fn count(&self) -> usize {
        0
    }
    pub async fn inventory(&self) -> Result<Value> {
        Ok(json!({"contexts":0,"readers":0,"tabs":0,"scoped_tabs":0}))
    }
    pub fn metrics(&self) -> Value {
        json!({"contexts":0,"readers":0})
    }
    pub async fn shutdown(&self) {}
}
