use crate::{
    native_protocol::{REQUEST_LIMIT, RESPONSE_LIMIT, read_frame, write_frame},
    process::BrowserProcess,
};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{Cursor, Write},
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::{
    net::UnixListener,
    process::Command,
    sync::{mpsc, oneshot},
};
use zip::{ZipWriter, write::SimpleFileOptions};

const HOST: &str = "oas.native";
const EXTENSION: &str = "native@openagentsearch.local";
static STARTING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
type Replies = Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>;

pub struct Browser {
    inner: Arc<Instance>,
    context: Option<String>,
}
struct Instance {
    generation: String,
    _process: tokio::sync::Mutex<BrowserProcess>,
    _profile: tempfile::TempDir,
    tx: mpsc::Sender<Value>,
    replies: Replies,
    next: AtomicU64,
    contexts: Arc<AtomicUsize>,
    readers: Arc<AtomicUsize>,
    task: tokio::task::JoinHandle<()>,
}

fn extension(storage: &Value, shared: bool) -> Result<Vec<u8>> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let manifest = json!({"manifest_version":2,"name":"OpenAgentSearch browser controller","version":"1.0.0",
        "browser_specific_settings":{"gecko":{"id":EXTENSION}},
        "permissions":["proxy","nativeMessaging","tabs","contextualIdentities","cookies","webRequest","webRequestBlocking","<all_urls>"],
        "background":{"scripts":["config.js","search-state.js","search-readiness.js","resources.js","slot-routing.js","site-freshness.js","query-node-pure.js","site-background.js","background.js"]},
        "content_scripts":[{"matches":["<all_urls>"],"js":["search-state.js","dom-text.js","search-material.js","google.js","baidu.js","form.js","search.js","layout.js","site-dom.js","site-auth.js","site-freshness.js","site-archive.js","query-node.js","content.js"],"run_at":"document_start"}]});
    let files = [
        ("manifest.json", manifest.to_string()),
        (
            "config.js",
            format!(
                "const OAS_ALLOWED_HOSTS={};const OAS_NATIVE_DEBUG={};const OAS_SHARED={};",
                json!(
                    std::env::var("OAS_EGRESS_ALLOW_HOSTS")
                        .unwrap_or_default()
                        .split(',')
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                ),
                std::env::var("OAS_NATIVE_DEBUG").as_deref() == Ok("1"),
                shared
            ),
        ),
        ("resources.js", include_str!("native/resources.js").into()),
        (
            "slot-routing.js",
            include_str!("native/slot-routing.js").into(),
        ),
        ("background.js", include_str!("native/background.js").into()),
        ("form.js", include_str!("native/form.js").into()),
        (
            "site-background.js",
            include_str!("native/site-background.js").into(),
        ),
        (
            "site-freshness.js",
            include_str!("native/site-freshness.js").into(),
        ),
        ("site-dom.js", include_str!("native/site-dom.js").into()),
        ("query-node.js", include_str!("native/query-node.js").into()),
        (
            "query-node-pure.js",
            include_str!("native/query-node-pure.js").into(),
        ),
        ("site-auth.js", include_str!("native/site-auth.js").into()),
        (
            "site-archive.js",
            include_str!("native/site-archive.js").into(),
        ),
        ("dom-text.js", include_str!("native/dom-text.js").into()),
        (
            "search-material.js",
            include_str!("native/search-material.js").into(),
        ),
        ("google.js", include_str!("native/google.js").into()),
        ("baidu.js", include_str!("native/baidu.js").into()),
        (
            "search-readiness.js",
            include_str!("native/search-readiness.js").into(),
        ),
        (
            "search-state.js",
            include_str!("native/search-state.js").into(),
        ),
        ("content.js", include_str!("native/content.js").into()),
        (
            "search.js",
            format!(
                "function oasReadSearch(){{\n{}\n}}",
                include_str!("search.js")
            ),
        ),
        (
            "layout.js",
            format!(
                "function oasBuildLayout(){{\n{}\n}}",
                include_str!("layout.js")
            ),
        ),
    ];
    for (name, content) in files {
        zip.start_file(name, SimpleFileOptions::default())?;
        zip.write_all(content.as_bytes())?;
    }
    for (index, (origin, entries)) in storage.as_object().into_iter().flatten().enumerate() {
        let scoped = json!({(origin):entries});
        zip.start_file(
            format!("session-state-{index}.js"),
            SimpleFileOptions::default(),
        )?;
        zip.write_all(
            format!(
                "(()=>{{const OAS_SESSION_STORAGE={scoped};\n{}\n}})();",
                include_str!("native/session-state.js")
            )
            .as_bytes(),
        )?;
    }
    Ok(zip.finish()?.into_inner())
}

fn prepare(root: &Path, proxy_port: u16, socket: &Path, token: &str, shared: bool) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let profile = root.join("profile");
    let hosts = root.join("home/.mozilla/native-messaging-hosts");
    std::fs::create_dir_all(profile.join("extensions"))?;
    if let Ok(certificate) = std::env::var("SSL_CERT_FILE") {
        let database = format!("sql:{}", profile.display());
        if !profile.join("cert9.db").exists()
            && !std::process::Command::new("certutil")
                .args(["-N", "-d", &database, "--empty-password"])
                .status()?
                .success()
        {
            anyhow::bail!("could not initialize Firefox certificate database");
        }
        let _ = std::process::Command::new("certutil")
            .args(["-D", "-d", &database, "-n", "OpenAgentSearch configured CA"])
            .output();
        if !std::process::Command::new("certutil")
            .args([
                "-A",
                "-d",
                &database,
                "-n",
                "OpenAgentSearch configured CA",
                "-t",
                "C,,",
                "-i",
                &certificate,
            ])
            .status()?
            .success()
        {
            anyhow::bail!("could not import configured Firefox certificate authority");
        }
    }
    std::fs::create_dir_all(&hosts)?;
    let session_file = profile.join("oas-session.json");
    let session: Value = if session_file.exists() {
        serde_json::from_slice(&std::fs::read(&session_file)?)
            .context("SITE_PROFILE_RESTORE_FAILED")?
    } else {
        json!({})
    };
    std::fs::write(
        profile.join("extensions").join(format!("{EXTENSION}.xpi")),
        extension(
            &session.get("storages").cloned().unwrap_or(json!({})),
            shared,
        )?,
    )?;
    std::fs::write(
        hosts.join(format!("{HOST}.json")),
        json!({"name":HOST,"description":"Private OpenAgentSearch Native Messaging host",
        "path":std::env::current_exe()?,"type":"stdio","allowed_extensions":[EXTENSION]})
        .to_string(),
    )?;
    let config = hosts.join("bridge.json");
    std::fs::write(&config, json!({"socket":socket,"token":token}).to_string())?;
    std::fs::set_permissions(config, std::fs::Permissions::from_mode(0o600))?;
    let mut prefs = json!({
        "xpinstall.signatures.required":false,"extensions.autoDisableScopes":0,"extensions.enabledScopes":15,"extensions.startupScanScopes":15,
        "browser.startup.page":0,"browser.startup.homepage":"about:blank","browser.sessionstore.resume_from_crash":false,
        "browser.shell.checkDefaultBrowser":false,"browser.aboutwelcome.enabled":false,"browser.newtabpage.enabled":false,
        "browser.formfill.enable":false,"signon.rememberSignons":false,"signon.autofillForms":false,
        "extensions.formautofill.addresses.enabled":false,"extensions.formautofill.creditCards.enabled":false,
        "browser.cache.disk.enable":true,"browser.cache.memory.enable":true,"browser.cache.disk.capacity":32768,
        "browser.cache.disk.parent_directory":profile.join("http-cache"),
        "network.proxy.type":1,"network.proxy.http":"127.0.0.1","network.proxy.http_port":proxy_port,
        "network.proxy.ssl":"127.0.0.1","network.proxy.ssl_port":proxy_port,"network.proxy.no_proxies_on":"","network.proxy.failover_direct":false,"network.proxy.allow_hijacking_localhost":true,
        "network.dns.disablePrefetch":true,"network.prefetch-next":false,"network.trr.mode":5,"network.http.http3.enable":false,
        "media.peerconnection.enabled":false,"media.autoplay.default":5,"media.volume_scale":"0.0",
        "dom.ipc.processCount":1,"dom.ipc.processPrelaunch.enabled":false,"dom.ipc.processCount.webIsolated":1,
        "privacy.userContext.enabled":true,"privacy.userContext.ui.enabled":true,
        "intl.accept_languages":"zh-CN,zh,en-US,en","devtools.console.stdout.content":std::env::var("OAS_NATIVE_DEBUG").as_deref()==Ok("1")
    });
    if shared {
        prefs.as_object_mut().unwrap().extend(
            json!({
                "dom.ipc.processReuse.unusedGraceMs":0,
                "browser.sessionstore.max_tabs_undo":0,"browser.sessionstore.max_windows_undo":0,
                "browser.sessionhistory.max_total_viewers":0
            })
            .as_object()
            .unwrap()
            .clone(),
        );
    }
    let lines = prefs
        .as_object()
        .unwrap()
        .iter()
        .map(|(key, value)| format!("user_pref({},{});", json!(key), value))
        .collect::<Vec<_>>()
        .join("\n");
    std::fs::write(profile.join("user.js"), lines)?;
    Ok(())
}

struct Pending {
    id: u64,
    replies: Replies,
}
impl Drop for Pending {
    fn drop(&mut self) {
        self.replies.lock().unwrap().remove(&self.id);
    }
}

impl Browser {
    pub async fn start(proxy_port: u16) -> Result<Self> {
        Self::start_instance(proxy_port, None, None, true).await
    }
    pub async fn start_site(
        proxy_port: u16,
        profile: Option<&str>,
        display: Option<&str>,
    ) -> Result<Self> {
        Self::start_instance(proxy_port, profile, display, false).await
    }
    async fn start_instance(
        proxy_port: u16,
        profile: Option<&str>,
        display: Option<&str>,
        shared: bool,
    ) -> Result<Self> {
        let _starting = STARTING.acquire().await?;
        let root = tempfile::Builder::new().prefix("oas-native-").tempdir()?;
        if let Some(profile) = profile {
            std::fs::create_dir_all(root.path().join("profile"))?;
            crate::site_profile::restore(&root.path().join("profile"), profile)
                .map_err(|_| anyhow::anyhow!("SITE_PROFILE_RESTORE_FAILED"))?;
        }
        let socket = root.path().join("bridge.sock");
        let listener = UnixListener::bind(&socket)?;
        let token = format!("{}{}", oas_domain::id(), oas_domain::id());
        prepare(root.path(), proxy_port, &socket, &token, shared)?;
        let mut command =
            Command::new(std::env::var("FIREFOX_BINARY").unwrap_or_else(|_| "firefox".into()));
        let debug = std::env::var("OAS_NATIVE_DEBUG").as_deref() == Ok("1");
        if let Some(display) = display {
            command.env("DISPLAY", display).arg("--kiosk");
        } else {
            command.arg("-headless");
        }
        command
            .args(["-no-remote", "-profile"])
            .arg(root.path().join("profile"))
            .args(["--width", "1440", "--height", "1000", "about:blank"])
            .env("HOME", root.path().join("home"))
            .env("LC_ALL", "C.UTF-8")
            .env("XDG_CONFIG_HOME", root.path().join("home/.config"))
            .env("XDG_CACHE_HOME", root.path().join("home/.cache"))
            .stdout(if debug {
                std::process::Stdio::inherit()
            } else {
                std::process::Stdio::null()
            })
            .stderr(if debug {
                std::process::Stdio::inherit()
            } else {
                std::process::Stdio::null()
            });
        let process = BrowserProcess::spawn(&mut command)?;
        let connection = async {
            loop {
                let (mut connection, _) = listener.accept().await?;
                let hello =
                    tokio::time::timeout(Duration::from_secs(1), read_frame(&mut connection, 1024))
                        .await;
                if hello.is_ok_and(|value| value.is_ok_and(|v| v["token"] == token)) {
                    return Ok::<_, anyhow::Error>(connection);
                }
            }
        }
        .await?;
        let (mut read, mut write) = connection.into_split();
        let (tx, mut rx) = mpsc::channel::<Value>(16);
        let replies: Replies = Arc::new(Mutex::new(HashMap::new()));
        let pending = replies.clone();
        let contexts = Arc::new(AtomicUsize::new(0));
        let readers = Arc::new(AtomicUsize::new(0));
        let context_count = contexts.clone();
        let reader_count = readers.clone();
        let task = tokio::spawn(async move {
            let receive = async {
                loop {
                    let value = read_frame(&mut read, RESPONSE_LIMIT).await?;
                    if let Some(n) = value["context_count"].as_u64() {
                        context_count.store(n as usize, Ordering::Relaxed);
                    }
                    if let Some(n) = value["reader_count"].as_u64() {
                        reader_count.store(n as usize, Ordering::Relaxed);
                    }
                    if let Some(id) = value["id"].as_u64()
                        && let Some(reply) = pending.lock().unwrap().remove(&id)
                    {
                        let _ = reply.send(value);
                    }
                }
                #[allow(unreachable_code)]
                Ok::<(), anyhow::Error>(())
            };
            let send = async {
                while let Some(value) = rx.recv().await {
                    write_frame(&mut write, &value, REQUEST_LIMIT).await?;
                }
                Ok::<(), anyhow::Error>(())
            };
            tokio::select! {_=receive=>{},_=send=>{}}
            pending.lock().unwrap().clear();
        });
        let browser = Self {
            context: None,
            inner: Arc::new(Instance {
                generation: oas_domain::id(),
                _process: tokio::sync::Mutex::new(process),
                _profile: root,
                tx,
                replies,
                next: AtomicU64::new(1),
                contexts,
                readers,
                task,
            }),
        };
        let state = browser
            .call("health", json!({}), Duration::from_secs(3))
            .await?;
        if state["driver"] != "native_messaging" || state["webdriver"] != false {
            bail!("native browser automation state invalid")
        }
        let session_file = browser
            .inner
            ._profile
            .path()
            .join("profile/oas-session.json");
        if session_file.exists() {
            let session: Value = serde_json::from_slice(&std::fs::read(&session_file)?)
                .context("SITE_PROFILE_RESTORE_FAILED")?;
            let cookies = session["cookies"].as_array().cloned().unwrap_or_default();
            let origins = session["storages"]
                .as_object()
                .map(|map| map.keys().cloned().collect::<Vec<_>>())
                .unwrap_or_default();
            browser
                .call(
                    "site_restore",
                    json!({"cookies":[],"storage_origins":origins}),
                    Duration::from_secs(5),
                )
                .await
                .context("SITE_PROFILE_RESTORE_FAILED")?;
            for chunk in cookies.chunks(64) {
                browser
                    .call(
                        "site_restore",
                        json!({"cookies":chunk}),
                        Duration::from_secs(5),
                    )
                    .await
                    .context("SITE_PROFILE_RESTORE_FAILED")?;
            }
        }
        Ok(browser)
    }

    pub async fn snapshot(&mut self) -> Result<String> {
        let state = self
            .call("site_export", json!({}), Duration::from_secs(3))
            .await?;
        std::fs::write(
            self.inner._profile.path().join("profile/oas-session.json"),
            serde_json::to_vec(&state)?,
        )?;
        self.inner.shutdown().await;
        crate::site_profile::snapshot(&self.inner._profile.path().join("profile"))
    }

    pub async fn close_context(&mut self) -> Result<()> {
        if let Some(id) = self.context.clone()
            && self
                .inner
                .call(
                    None,
                    "context_close",
                    json!({"context":id}),
                    Duration::from_secs(3),
                )
                .await
                .is_err()
        {
            self.inner.shutdown().await;
        }
        self.context = None;
        Ok(())
    }
    pub async fn shutdown(&self) {
        self.inner.shutdown().await;
    }
    pub async fn initialize_context(&self, port: u16) -> Result<()> {
        let id = self.context.as_ref().context("missing browser context")?;
        self.inner
            .call(
                None,
                "context_open",
                json!({"context":id,"port":port}),
                Duration::from_secs(3),
            )
            .await?;
        Ok(())
    }
    pub fn connected(&self) -> bool {
        !self.inner.task.is_finished() && !self.inner.tx.is_closed()
    }
    pub fn generation(&self) -> &str {
        &self.inner.generation
    }
    pub async fn call(&self, op: &str, args: Value, timeout: Duration) -> Result<Value> {
        self.inner
            .call(self.context.as_deref(), op, args, timeout)
            .await
    }
}
impl Instance {
    async fn shutdown(&self) {
        self.task.abort();
        self.replies.lock().unwrap().clear();
        self._process.lock().await.shutdown().await;
    }
    async fn call(
        &self,
        context: Option<&str>,
        op: &str,
        args: Value,
        timeout: Duration,
    ) -> Result<Value> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.replies.lock().unwrap().insert(id, tx);
        let _pending = Pending {
            id,
            replies: self.replies.clone(),
        };
        self.tx
            .send(json!({"id":id,"context":context,"op":op,"args":args,"timeout_ms":timeout.as_millis() as u64}))
            .await
            .context("native host disconnected")?;
        let value = tokio::time::timeout(timeout, rx)
            .await
            .map_err(|_| anyhow::anyhow!("UPSTREAM_TIMEOUT"))?
            .context("native host disconnected")?;
        if let Some(code) = value["error"].as_str() {
            if let Some(status) = value["details"]["source_status"]
                .as_u64()
                .filter(|s| (400..600).contains(s))
            {
                return Err(anyhow::Error::new(crate::SourceStatus {
                    code: code.into(),
                    status: status as u16,
                    retry_after_ms: value["details"]["retry_after_ms"].as_i64(),
                    url: value["details"]["source_url"]
                        .as_str()
                        .unwrap_or_default()
                        .into(),
                }));
            }
            if code.starts_with("SITE_") {
                bail!("{code}");
            }
            bail!(
                "{}",
                match code {
                    "ENDPOINT_RISK_CONTROL"
                    | "ACCESS_DENIED"
                    | "UPSTREAM_TIMEOUT"
                    | "SEARCH_ENGINE_UNAVAILABLE"
                    | "SEARCH_RESULTS_UNAVAILABLE"
                    | "CONTENT_UNAVAILABLE"
                    | "URL_NOT_ALLOWED" => code,
                    _ => "BROWSER_FAILED",
                }
            );
        }
        Ok(value["result"].clone())
    }
}

impl Drop for Instance {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Drop for Browser {
    fn drop(&mut self) {
        if let Some(id) = self.context.take() {
            let inner = self.inner.clone();
            if let Ok(runtime) = tokio::runtime::Handle::try_current() {
                runtime.spawn(async move {
                    if inner
                        .call(
                            None,
                            "context_close",
                            json!({"context":id}),
                            Duration::from_secs(3),
                        )
                        .await
                        .is_err()
                    {
                        inner.shutdown().await;
                    }
                });
            }
        }
    }
}
#[derive(Default)]
pub struct SharedHost {
    current: tokio::sync::Mutex<Option<Arc<Instance>>>,
    generation: std::sync::RwLock<String>,
}
impl SharedHost {
    async fn instance(&self) -> Result<Arc<Instance>> {
        let mut current = self.current.lock().await;
        if current
            .as_ref()
            .is_some_and(|b| b.task.is_finished() || b.tx.is_closed())
            && let Some(old) = current.take()
        {
            self.generation.write().unwrap().clear();
            old.shutdown().await;
        }
        if current.is_none() {
            *current = Some(
                tokio::time::timeout(Duration::from_secs(12), Browser::start(9))
                    .await
                    .context("native startup timed out")??
                    .inner
                    .clone(),
            );
            *self.generation.write().unwrap() = current.as_ref().unwrap().generation.clone();
        }
        Ok(current.as_ref().unwrap().clone())
    }
    pub async fn start(&self) -> Result<()> {
        self.instance().await?;
        Ok(())
    }
    pub fn generation(&self) -> String {
        self.generation.read().unwrap().clone()
    }
    pub fn metrics(&self) -> Value {
        self.current.try_lock().ok().and_then(|g|g.as_ref().map(|b|json!({"contexts":b.contexts.load(Ordering::Relaxed),"readers":b.readers.load(Ordering::Relaxed)}))).unwrap_or(json!({"contexts":0,"readers":0}))
    }
    pub fn count(&self) -> usize {
        self.current
            .try_lock()
            .ok()
            .and_then(|g| {
                g.as_ref()
                    .map(|b| usize::from(!b.task.is_finished() && !b.tx.is_closed()))
            })
            .unwrap_or(0)
    }
    pub async fn open(&self) -> Result<Browser> {
        let inner = self.instance().await?;
        let id = oas_domain::id();
        let browser = Browser {
            inner,
            context: Some(id.clone()),
        };
        Ok(browser)
    }
    pub async fn inventory(&self) -> Result<Value> {
        let current = self.current.lock().await.clone();
        if let Some(current) = current {
            current
                .call(None, "inventory", json!({}), Duration::from_secs(2))
                .await
        } else {
            Ok(json!({"contexts":0,"readers":0,"tabs":0,"scoped_tabs":0}))
        }
    }
    pub async fn shutdown(&self) {
        if let Some(inner) = self.current.lock().await.take() {
            self.generation.write().unwrap().clear();
            inner.shutdown().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    #[test]
    fn restored_origins_on_the_same_host_cannot_seed_each_others_session_storage() {
        let bytes=extension(&json!({"https://example.test:1":[["token","first-session"]],"https://example.test:2":[["token","second-session"]]}), false).unwrap();
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut first = String::new();
        zip.by_name("session-state-0.js")
            .unwrap()
            .read_to_string(&mut first)
            .unwrap();
        let mut second = String::new();
        zip.by_name("session-state-1.js")
            .unwrap()
            .read_to_string(&mut second)
            .unwrap();
        assert!(first.contains("first-session") && !first.contains("second-session"));
        assert!(second.contains("second-session") && !second.contains("first-session"));
    }
}
