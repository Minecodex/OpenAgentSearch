use crate::{App, authorized, egress, native, pool, process::BrowserProcess};
#[path = "node_worker.rs"]
mod node;
use anyhow::{Context, Result, bail};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    routing::post,
};
use oas_domain::sites;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::{Mutex, OwnedMutexGuard, OwnedSemaphorePermit},
};

#[derive(Default)]
pub struct Jobs {
    pub jobs: Mutex<HashMap<String, Arc<Mutex<Job>>>>,
}
pub struct Job {
    browser: native::Browser,
    _display: BrowserProcess,
    _egress: egress::Egress,
    _slot: OwnedSemaphorePermit,
    _page: OwnedMutexGuard<pool::Slot>,
    display: String,
    owner: String,
    origin: String,
    login_origins: Vec<String>,
    pointer_document: Option<String>,
    manual: bool,
    public: bool,
    proxy: Option<Value>,
}
// Only anonymous browsers can enter this cache. Each job creates and removes
// a Firefox container; account profiles and manual sign-in never enter it.
pub struct IdleSite {
    browser: native::Browser,
    display: BrowserProcess,
    egress: egress::Egress,
    name: String,
    proxy: Option<Value>,
}
impl IdleSite {
    pub(crate) async fn shutdown(mut self) {
        let _ = self.egress.set_active(false).await;
        self.browser.shutdown().await;
        self.display.shutdown().await;
    }
    pub(crate) fn matches_proxy(&self, proxy: Option<&Value>) -> bool {
        self.proxy.as_ref().map(|p| (&p["id"], &p["version"]))
            == proxy.map(|p| (&p["id"], &p["version"]))
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    job_id: String,
    owner: String,
    pod_uid: String,
    #[serde(default)]
    worker_boot: String,
    #[serde(default)]
    browser_generation: String,
    #[serde(default)]
    slot: Option<oas_domain::worker::SlotGrant>,
    action: String,
    #[serde(default = "budget")]
    deadline_ms: u64,
    #[serde(default)]
    input: Value,
}
fn budget() -> u64 {
    15000
}
pub fn router() -> Router<App> {
    Router::new().route(
        "/internal/site-jobs",
        post(handle).layer(DefaultBodyLimit::max(90 * 1024 * 1024)),
    )
}
async fn display() -> Result<(String, BrowserProcess)> {
    // Xvfb allocates and locks the display itself. Testing for a random socket
    // after spawning could accidentally attach to another account's display.
    let mut command = Command::new("Xvfb");
    command
        .args([
            "-displayfd",
            "1",
            "-screen",
            "0",
            "1440x1000x24",
            "-nolisten",
            "tcp",
            "-noreset",
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
    let mut child = BrowserProcess::spawn(&mut command)?;
    let mut output = BufReader::new(child.take_stdout().context("SITE_DISPLAY_UNAVAILABLE")?);
    let mut number = String::new();
    tokio::time::timeout(Duration::from_secs(3), output.read_line(&mut number))
        .await
        .context("SITE_DISPLAY_UNAVAILABLE")??;
    let number = number
        .trim()
        .parse::<u16>()
        .context("SITE_DISPLAY_UNAVAILABLE")?;
    Ok((format!(":{number}"), child))
}
async fn input(job: &Job, args: &[&str], text: Option<&str>) -> Result<()> {
    let mut command = Command::new("xdotool");
    command
        .args(args)
        .env("DISPLAY", &job.display)
        .env("LC_ALL", "C.UTF-8")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    if text.is_some() {
        command.stdin(std::process::Stdio::piped());
    }
    let mut child = command.kill_on_drop(true).spawn()?;
    if let Some(text) = text {
        let mut stdin = child.stdin.take().context("site input pipe")?;
        stdin.write_all(text.as_bytes()).await?;
        drop(stdin);
    }
    if !child.wait().await?.success() {
        bail!("SITE_INPUT_FAILED");
    }
    Ok(())
}
async fn focus_pointer(job: &Job, x: i64, y: i64) -> Result<()> {
    if !(0..1440).contains(&x) || !(0..1000).contains(&y) {
        bail!("SITE_INPUT_INVALID");
    }
    input(job, &["mousemove", &x.to_string(), &y.to_string()], None).await?;
    // Without a window manager the pointer can report the root window. Each
    // display belongs to one browser; explicitly focus its visible GTK window.
    let found = Command::new("xdotool")
        .args(["search", "--onlyvisible", "--class", "firefox"])
        .env("DISPLAY", &job.display)
        .output()
        .await?;
    let window = String::from_utf8_lossy(&found.stdout)
        .split_whitespace()
        .rfind(|id| id.parse::<u64>().is_ok_and(|n| n > 1))
        .map(str::to_owned);
    let window = window.context("SITE_INPUT_FAILED")?;
    input(job, &["windowfocus", "--sync", &window], None).await?;
    tokio::time::sleep(Duration::from_millis(80)).await;
    Ok(())
}
async fn pointer(job: &Job, x: i64, y: i64) -> Result<()> {
    focus_pointer(job, x, y).await?;
    input(job, &["click", "1"], None).await?;
    tokio::time::sleep(Duration::from_millis(80)).await;
    Ok(())
}
async fn type_text(job: &Job, text: &str) -> Result<()> {
    if text.is_ascii() {
        return input(
            job,
            &["type", "--clearmodifiers", "--file", "-"],
            Some(text),
        )
        .await;
    }
    // XTest Unicode key mappings are not reliable across GTK/XIM clients.
    // A private per-display clipboard preserves trusted input and UTF-8.
    let mut owner = Command::new("xclip")
        .args([
            "-selection",
            "clipboard",
            "-in",
            "-quiet",
            "-target",
            "UTF8_STRING",
        ])
        .env("DISPLAY", &job.display)
        .env("LC_ALL", "C.UTF-8")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let mut writer = owner.stdin.take().context("SITE_INPUT_FAILED")?;
    writer.write_all(text.as_bytes()).await?;
    drop(writer);
    let mut ready = false;
    for _ in 0..20 {
        let value = Command::new("xclip")
            .args(["-selection", "clipboard", "-out", "-target", "UTF8_STRING"])
            .env("DISPLAY", &job.display)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .output()
            .await?;
        if value.status.success() && value.stdout == text.as_bytes() {
            ready = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    if !ready {
        bail!("SITE_INPUT_FAILED");
    }
    input(job, &["key", "--clearmodifiers", "ctrl+v"], None).await?;
    tokio::time::sleep(Duration::from_millis(200)).await;
    let _ = owner.start_kill();
    let _ = owner.wait().await;
    Ok(())
}
async fn release_pointer(job: &mut Job) -> Result<()> {
    if job.pointer_document.is_some() {
        let _ = job
            .browser
            .call("site_cancel_pointer", json!({}), Duration::from_millis(600))
            .await;
        input(job, &["mousemove", "0", "0", "mouseup", "1"], None).await?;
        job.pointer_document = None;
    }
    Ok(())
}
async fn handle(
    State(app): State<App>,
    headers: HeaderMap,
    Json(request): Json<Request>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if !authorized(&headers, &app.key) {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({"code":"UNAUTHORIZED"})),
        ));
    }
    if request.pod_uid != app.uid
        || !request.worker_boot.is_empty() && request.worker_boot != app.boot
    {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({"code":"WORKER_REPLACED"})),
        ));
    }
    if app.role != oas_domain::worker::WorkerRole::Interactive {
        return Err((
            StatusCode::CONFLICT,
            Json(json!({"code":"WORKER_ROLE_MISMATCH"})),
        ));
    }
    let action = match request.action.as_str() {
        "open" => "open",
        "close" | "cancel" => "close",
        _ => "site",
    };
    let control = app
        .registry
        .enter(&request.job_id, &request.owner, action, request.deadline_ms)
        .await
        .map_err(|e| {
            (
                StatusCode::from_u16(e.status).unwrap(),
                Json(json!({"code":e.code})),
            )
        })?;
    let _gate = control.gate.lock().await;
    if request.action == "open" {
        let ttl = if request.input["manual"] == true {
            900000
        } else {
            request.input["job_ttl_ms"]
                .as_u64()
                .unwrap_or(request.deadline_ms)
                .clamp(
                    1,
                    oas_domain::request_timeouts::MAX_MS
                        + oas_domain::request_timeouts::JOB_GRACE_MS,
                )
        };
        app.registry
            .site_deadline(&request.job_id, &request.owner, Duration::from_millis(ttl))
            .await;
    }
    let deadline = Duration::from_millis(request.deadline_ms.max(1));
    let result = if action == "close" {
        perform(&app, &request).await
    } else {
        tokio::select! {
            _=control.cancel.cancelled()=>Err(anyhow::anyhow!("CANCELLED")),
            result=tokio::time::timeout(deadline,perform(&app,&request))=>result.unwrap_or_else(|_|Err(anyhow::anyhow!("UPSTREAM_TIMEOUT")))
        }
    };
    result.map(Json).map_err(|e| {
        tracing::warn!(action=%request.action,method=request.input["method"].as_str().unwrap_or(""),error=%e,"site browser operation failed");
        let code = e.to_string();
        let code = if code.contains("native host connection timed out") {
            "SITE_BRIDGE_TIMEOUT".into()
        } else if code.starts_with("SITE_")
            || [
                "URL_NOT_ALLOWED",
                "ACCESS_DENIED",
                "UPSTREAM_TIMEOUT",
                "CANCELLED",
            ]
            .contains(&code.as_str())
        {
            code
        } else {
            "SITE_BROWSER_FAILED".into()
        };
        (StatusCode::BAD_GATEWAY, Json(json!({"code":code})))
    })
}
async fn perform(app: &App, request: &Request) -> Result<Value> {
    if request.action == "cancel" {
        close_id(app, &request.job_id).await;
        return Ok(json!({"closed":true}));
    }
    if request.action == "open" {
        if app
            .site_jobs
            .jobs
            .lock()
            .await
            .contains_key(&request.job_id)
        {
            bail!("SITE_JOB_EXISTS");
        }
        let url = request.input["url"].as_str().context("url")?;
        let parsed = url::Url::parse(url)?;
        if !["http", "https"].contains(&parsed.scheme())
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            bail!("URL_NOT_ALLOWED");
        }
        egress::validate_host(
            parsed.host_str().context("host")?,
            parsed.port_or_known_default().context("port")?,
        )
        .await?;
        let permit = app.slots.clone().try_acquire_owned()?;
        let proxy = request.input.get("proxy").filter(|p| !p.is_null()).cloned();
        let manual = request.input["manual"] == true;
        let public = !manual && request.input["profile"].is_null();
        let mut page = app
            .pages
            .reserve_site_grant(proxy.as_ref(), public, request.slot.as_ref())
            .await?;
        let mut cached = page.site.take();
        if cached
            .as_ref()
            .is_some_and(|old| !public || !old.matches_proxy(proxy.as_ref()))
        {
            cached.take().unwrap().shutdown().await;
        }
        let (browser, display, egress, name) = if let Some(old) = cached {
            old.egress.set_active(true).await?;
            (old.browser, old.display, old.egress, old.name)
        } else {
            let egress = egress::Egress::open(proxy.clone()).await?;
            let (name, display) = display().await?;
            let browser = native::Browser::start_site(
                egress.port,
                request.input["profile"].as_str(),
                Some(&name),
            )
            .await?;
            (browser, display, egress, name)
        };
        let mut observation = browser
            .call(
                "site_open",
                json!({"url":url,"auth":manual,"isolated":public,"archive":!manual && request.input["archive"] == true}),
                Duration::from_millis(request.deadline_ms),
            )
            .await?;
        observation["_browser_generation"] = json!(browser.generation());
        let job = Job {
            browser,
            _display: display,
            _egress: egress,
            _slot: permit,
            _page: page,
            display: name,
            owner: request.owner.clone(),
            origin: parsed.origin().ascii_serialization(),
            login_origins: request.input["login_origins"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|o| sites::login_origin(o))
                .map(str::to_owned)
                .collect(),
            pointer_document: None,
            manual,
            public,
            proxy,
        };
        app.site_jobs
            .jobs
            .lock()
            .await
            .insert(request.job_id.clone(), Arc::new(Mutex::new(job)));
        return Ok(observation);
    }
    let job_ref = app
        .site_jobs
        .jobs
        .lock()
        .await
        .get(&request.job_id)
        .cloned()
        .context("SITE_JOB_NOT_FOUND")?;
    let mut job = job_ref.lock().await;
    if job.owner != request.owner {
        bail!("SITE_OWNER_CHANGED");
    }
    if !request.browser_generation.is_empty()
        && request.browser_generation != job.browser.generation()
    {
        bail!("SITE_BROWSER_CLOSED");
    }
    if request.slot.as_ref().is_some_and(|g| {
        g.binding.id != job._page.binding.id || g.binding.generation != job._page.binding.generation
    }) {
        bail!("SITE_BROWSER_CLOSED");
    }
    let timeout = Duration::from_millis(request.deadline_ms);
    if request.action == "node_op" {
        if job.manual {
            bail!("SITE_ACTION_FORBIDDEN");
        }
        return node::operation(&mut job, &request.input, timeout).await;
    }
    if request.action == "pointer_release" {
        if !job.manual {
            bail!("SITE_ACTION_FORBIDDEN");
        }
        release_pointer(&mut job).await?;
        return Ok(json!({"accepted":true}));
    }
    if ["auth_observe", "auth_act", "auth_grant_origin"].contains(&request.action.as_str()) {
        if !job.manual {
            bail!("SITE_ACTION_FORBIDDEN");
        }
        if request.action == "auth_grant_origin" {
            let observed = job
                .browser
                .call("site_auth_observe", json!({}), timeout)
                .await?;
            let origin = request.input["origin"]
                .as_str()
                .context("SITE_ACTION_INVALID")?;
            if observed["document_id"] != request.input["document_id"]
                || observed["origin"] != origin
                || !sites::login_origin(origin)
            {
                bail!("SITE_DOCUMENT_CHANGED");
            }
            if !job.login_origins.iter().any(|o| o == origin) {
                job.login_origins.push(origin.to_owned());
            }
            return Ok(json!({"accepted":true}));
        }
        let mut payload = request.input.clone();
        let origins = std::iter::once(&job.origin)
            .chain(&job.login_origins)
            .collect::<Vec<_>>();
        if request.action == "auth_observe" {
            let mut observed = job
                .browser
                .call("site_auth_observe", json!({}), timeout)
                .await?;
            observed["origin_approved"] =
                json!(origins.iter().any(|o| observed["origin"] == o.as_str()));
            return Ok(observed);
        }
        payload["origins"] = json!(origins);
        if job.pointer_document.is_some() {
            bail!("SITE_ACTION_FORBIDDEN");
        }
        return job.browser.call("site_auth_act", payload, timeout).await;
    }
    if request.action == "close" {
        let profile = if request.input["save"] == true {
            Some(job.browser.snapshot().await?)
        } else {
            None
        };
        let clean = if job.public {
            match job.browser.call("site_reset", json!({}), timeout).await {
                Ok(_) => true,
                Err(error) => {
                    tracing::warn!(%error,"anonymous browser cleanup failed");
                    false
                }
            }
        } else {
            false
        };
        drop(job);
        drop(job_ref);
        retire(app, &request.job_id, clean).await;
        return Ok(json!({"closed":true,"profile":profile}));
    }
    if request.action == "frame" {
        let result = job.browser.call("site_frame", json!({}), timeout).await;
        if job.pointer_document.as_ref().is_some_and(|d| {
            result.as_ref().ok().and_then(|v| v["document_id"].as_str()) != Some(d.as_str())
        }) {
            let _ = release_pointer(&mut job).await;
        }
        return result;
    }
    if request.action == "input" {
        if !job.manual {
            bail!("SITE_ACTION_FORBIDDEN");
        }
        let state = job
            .browser
            .call("site_observe", json!({"auth":true}), timeout)
            .await?;
        if state["document_id"] != request.input["document_id"] {
            let _ = release_pointer(&mut job).await;
            bail!("SITE_DOCUMENT_CHANGED");
        }
        match request.input["kind"].as_str().unwrap_or("") {
            "pointer" => {
                let x = request.input["x"].as_i64().context("x")?;
                let y = request.input["y"].as_i64().context("y")?;
                if !(0..state["viewport"]["width"].as_i64().unwrap_or(0)).contains(&x)
                    || !(0..state["viewport"]["height"].as_i64().unwrap_or(0)).contains(&y)
                    || request
                        .input
                        .get("button")
                        .is_some_and(|b| b != 0 && b != "left")
                {
                    bail!("SITE_INPUT_INVALID");
                }
                let x = x + state["viewport"]["screen_x"].as_i64().unwrap_or(0);
                let y = y + state["viewport"]["screen_y"].as_i64().unwrap_or(0);
                let doc = state["document_id"]
                    .as_str()
                    .context("SITE_DOCUMENT_CHANGED")?;
                if job.pointer_document.as_ref().is_some_and(|d| d != doc) {
                    release_pointer(&mut job).await?;
                }
                match request.input["phase"].as_str().unwrap_or("click") {
                    "click" if job.pointer_document.is_none() => pointer(&job, x, y).await?,
                    "down" if job.pointer_document.is_none() => {
                        focus_pointer(&job, x, y).await?;
                        input(&job, &["mousedown", "1"], None).await?;
                        job.pointer_document = Some(doc.to_owned());
                    }
                    "move" | "up" if job.pointer_document.is_some() => {
                        input(&job, &["mousemove", &x.to_string(), &y.to_string()], None).await?;
                        if request.input["phase"] == "up" {
                            input(&job, &["mouseup", "1"], None).await?;
                            job.pointer_document = None;
                        }
                    }
                    _ => bail!("SITE_INPUT_INVALID"),
                }
            }
            "text" => {
                type_text(
                    &job,
                    request.input["text"]
                        .as_str()
                        .filter(|s| s.len() <= 8192)
                        .context("text")?,
                )
                .await?
            }
            "key" => {
                let key = request.input["key"].as_str().context("key")?;
                if ![
                    "Return",
                    "Tab",
                    "BackSpace",
                    "Delete",
                    "Escape",
                    "Left",
                    "Right",
                    "Up",
                    "Down",
                    "Home",
                    "End",
                    "ctrl+a",
                    "ctrl+v",
                ]
                .contains(&key)
                {
                    bail!("SITE_INPUT_INVALID");
                }
                input(&job, &["key", "--clearmodifiers", key], None).await?;
            }
            "scroll" => {
                input(
                    &job,
                    &[
                        "click",
                        if request.input["delta"].as_i64().unwrap_or(0) > 0 {
                            "5"
                        } else {
                            "4"
                        },
                    ],
                    None,
                )
                .await?
            }
            _ => bail!("SITE_INPUT_INVALID"),
        }
        return Ok(json!({"accepted":true}));
    }
    if request.action == "act" {
        sites::safe_action(&request.input["action"])
            .map_err(|_| anyhow::anyhow!("SITE_ACTION_INVALID"))?;
        let action = &request.input["action"];
        let kind = action["action"].as_str().unwrap_or("");
        if !job.manual && ["select", "scroll"].contains(&kind) {
            return job.browser.call("site_activate",json!({"document_id":request.input["document_id"],"action":action,"manual":false,"credential_origin":job.origin}),timeout).await;
        }
        if kind == "navigate" {
            let target = url::Url::parse(action["url"].as_str().context("url")?)?;
            egress::validate_host(
                target.host_str().context("host")?,
                target.port_or_known_default().context("port")?,
            )
            .await?;
            return job
                .browser
                .call(
                    "site_navigate",
                    json!({"url":target.to_string(),"auth":job.manual,"document_id":request.input["document_id"],"ref":action["ref"]}),
                    timeout,
                )
                .await;
        }
        if kind == "scroll" {
            let up = action["value"]
                .as_f64()
                .or_else(|| action["value"].as_str().and_then(|v| v.parse::<f64>().ok()))
                .is_some_and(|v| v < 0.0);
            input(&job, &["click", if up { "4" } else { "5" }], None).await?;
            return Ok(json!({"accepted":true}));
        }
        if kind == "read" {
            let deadline = tokio::time::Instant::now() + timeout;
            tokio::time::sleep(Duration::from_millis(400)).await;
            return job
                .browser
                .call(
                    "site_observe",
                    json!({"auth":job.manual,"wait_for_response":!job.manual}),
                    deadline.saturating_duration_since(tokio::time::Instant::now()),
                )
                .await;
        }
        let prepared = job
            .browser
            .call(
                "site_prepare",
                json!({"document_id":request.input["document_id"],"action":action,
            "manual":job.manual,"credential_origin":job.origin}),
                timeout,
            )
            .await?;
        if kind == "fill"
            && prepared["tag"] != "textarea"
            && !["text", "search", "email", "url", "tel", ""]
                .contains(&prepared["type"].as_str().unwrap_or(""))
        {
            return job.browser.call("site_set_value",json!({"document_id":request.input["document_id"],"ref":action["ref"],"value":action["value"],"manual":job.manual}),timeout).await;
        }
        pointer(
            &job,
            prepared["x"].as_i64().context("x")?,
            prepared["y"].as_i64().context("y")?,
        )
        .await?;
        if ["fill", "credential"].contains(&kind) {
            input(&job, &["key", "--clearmodifiers", "ctrl+a"], None).await?;
            let text = if kind == "credential" {
                request.input["credential"]
                    .as_str()
                    .context("credential")?
                    .to_owned()
            } else {
                action["value"]
                    .as_str()
                    .map(str::to_owned)
                    .unwrap_or_else(|| action["value"].to_string())
            };
            type_text(&job, &text).await?;
        }
        if kind == "submit" {
            input(&job, &["key", "--clearmodifiers", "Return"], None).await?;
        }
        if kind == "select" {
            input(&job, &["key", "Home"], None).await?;
            for _ in 0..prepared["option_index"].as_u64().unwrap_or(0).min(512) {
                input(&job, &["key", "Down"], None).await?;
            }
            input(&job, &["key", "Return"], None).await?;
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
        return Ok(json!({"accepted":true}));
    }
    let op = match request.action.as_str() {
        "observe" => "site_observe",
        "mark" => "site_mark",
        "verify" => "site_verify",
        "identity" => "site_identity",
        "article" => "site_article",
        _ => bail!("SITE_ACTION_INVALID"),
    };
    job.browser.call(op, request.input.clone(), timeout).await
}
pub async fn close_id(app: &App, id: &str) {
    retire(app, id, false).await;
}
async fn retire(app: &App, id: &str, reuse: bool) {
    let job = app.site_jobs.jobs.lock().await.remove(id);
    if let Some(job) = job {
        if reuse {
            if let Ok(job) = Arc::try_unwrap(job) {
                let mut job = job.into_inner();
                let _ = job._egress.set_active(false).await;
                job._page.site_finished(Some(IdleSite {
                    browser: job.browser,
                    display: job._display,
                    egress: job._egress,
                    name: job.display,
                    proxy: job.proxy,
                }));
            }
        } else {
            let mut job = job.lock().await;
            let _ = release_pointer(&mut job).await;
            let _ = job._egress.set_active(false).await;
            job.browser.shutdown().await;
            job._display.shutdown().await;
            job._page.site_finished(None);
        }
    }
    app.registry.mark_closed(id).await;
}
