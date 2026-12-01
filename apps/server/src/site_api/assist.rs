use super::*;
use oas_domain::validation::allowed_fields;
use std::{collections::BTreeMap, sync::Arc, time::Instant};

type Session = Arc<Mutex<Flow>>;
struct StepFlight {
    session: Session,
    revision: u64,
    key: String,
    language: String,
    armed: bool,
}
impl Drop for StepFlight {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let (s, r, k, l) = (
            self.session.clone(),
            self.revision,
            self.key.clone(),
            self.language.clone(),
        );
        tokio::spawn(async move {
            let mut f = s.lock().await;
            if f.revision == r && f.busy {
                f.preempt();
                f.handoff("uncertain", Value::Null);
                let progress = f.progress(&l);
                f.replies.insert(k, progress);
            }
        });
    }
}
pub(super) struct Flow {
    revision: u64,
    steps: u8,
    sms: u8,
    password_submits: u8,
    code_submits: u8,
    waits: u8,
    corrected: bool,
    qr_seen: bool,
    last_sms: Option<Instant>,
    manual: bool,
    busy: bool,
    cancel: CancellationToken,
    state: &'static str,
    reason: &'static str,
    challenge: Value,
    replies: BTreeMap<String, Value>,
    last_view: Value,
}
impl Default for Flow {
    fn default() -> Self {
        Self {
            revision: 0,
            steps: 0,
            sms: 0,
            password_submits: 0,
            code_submits: 0,
            waits: 0,
            corrected: false,
            qr_seen: false,
            last_sms: None,
            manual: false,
            busy: false,
            cancel: CancellationToken::new(),
            state: "continue",
            reason: "ready",
            challenge: Value::Null,
            replies: BTreeMap::new(),
            last_view: Value::Null,
        }
    }
}
impl Flow {
    fn progress(&self, lang: &str) -> Value {
        let reason = if self.busy { "busy" } else { self.reason };
        let (zh, en) = match reason {
            "origin" => (
                "请核对绑定凭据的接收来源。",
                "Review the origin that will receive the bound credentials.",
            ),
            "origin_configuration" => (
                "请在网页设置中核对并添加此登录来源，然后重新登录。",
                "Review and add this login origin in the page settings, then restart sign-in.",
            ),
            "sms" => (
                "请输入您收到的验证码。",
                "Enter the verification code you received.",
            ),
            "qr" => (
                "请在登录窗口扫描二维码。",
                "Scan the QR code shown in the sign-in window.",
            ),
            "captcha" => (
                "请在登录窗口完成人工验证。",
                "Complete the verification in the sign-in window.",
            ),
            "identity" => (
                "请确认当前登录账号身份。",
                "Confirm the identity of the signed-in account.",
            ),
            "busy" => ("正在处理当前步骤。", "Processing the current step."),
            "observation_unavailable" => (
                "暂时无法读取当前登录页面。请检查登录窗口后继续。",
                "The current sign-in page could not be read. Check the sign-in window before continuing.",
            ),
            "complete" => ("账号身份已核验。", "The signed-in identity was verified."),
            "ready" | "advanced" => ("辅助登录进行中。", "Assisted sign-in is in progress."),
            _ => (
                "请在当前登录窗口检查并继续。",
                "Check the current sign-in window and continue.",
            ),
        };
        let challenge = &self.challenge;
        json!({"state":if self.busy{"waiting_user"}else{self.state},"mode":if self.manual{"manual"}else{"auto"},"reason":reason,"step":self.steps,"steps":self.steps,
            "revision":self.revision,"sms_sent":self.sms,"password_submits":self.password_submits,"instruction":if lang.starts_with("en"){en}else{zh},"challenge":challenge})
    }
    fn handoff(&mut self, reason: &'static str, challenge: Value) {
        self.state = "waiting_user";
        self.reason = reason;
        self.challenge = challenge;
    }
    fn preempt(&mut self) {
        self.cancel.cancel();
        self.cancel = CancellationToken::new();
        self.revision += 1;
        self.busy = false;
        self.manual = true;
        self.handoff("manual", Value::Null);
    }
    fn reserve(&mut self, kind: &str, password: bool) -> bool {
        if self.steps >= 16 {
            return false;
        }
        match kind {
            "send_sms"
                if self.sms >= 2
                    || self
                        .last_sms
                        .is_some_and(|n| n.elapsed() < Duration::from_secs(60)) =>
            {
                return false;
            }
            "send_sms" => {
                self.sms += 1;
                self.last_sms = Some(Instant::now());
            }
            "submit"
                if password && self.password_submits >= 1
                    || !password && self.code_submits >= 1 =>
            {
                return false;
            }
            "submit" if password => self.password_submits += 1,
            "submit" => self.code_submits += 1,
            "wait" if self.waits >= 2 => return false,
            "wait" => self.waits += 1,
            _ => {}
        }
        self.steps += 1;
        true
    }
}

pub fn router() -> Router<App> {
    Router::new()
        .route("/site-tasks/{task}/assist", get(status).post(step))
        .route("/site-tasks/{task}/assist/pause", post(pause))
        .route("/site-tasks/{task}/assist/approve", post(approve))
        .route("/site-tasks/{task}/assist/code", post(code))
}
async fn session(app: &App, key: &str) -> Session {
    app.site_jobs
        .assist
        .lock()
        .await
        .entry(key.to_owned())
        .or_default()
        .clone()
}
pub(super) async fn preempt(app: &App, key: &str) {
    session(app, key).await.lock().await.preempt();
}
pub(super) async fn retire(app: &App, key: &str) {
    if let Some(s) = app.site_jobs.assist.lock().await.remove(key) {
        s.lock().await.preempt();
    }
}
async fn status(
    State(app): State<App>,
    Path(SitePath { project: p, key: k }): Path<SitePath>,
    h: HeaderMap,
) -> axum::response::Response {
    let r = async {
        let task = app.repo.session_site_task(p, &k, &cookie(&h)).await?;
        if task["kind"] == "login"
            && task["state"] == "complete"
            && task["result"]["assist_progress"].is_object()
        {
            return Ok(task["result"]["assist_progress"].clone());
        }
        let handle = active_login_handle(&task, &h)?;
        let s = session(&app, &k).await;
        let mut f = s.lock().await;
        if !f.busy
            && !f.manual
            && matches!(
                f.reason,
                "qr" | "captcha" | "sms" | "origin" | "origin_configuration"
            )
        {
            let current = operate(&app, p, &handle, "auth_observe", json!({})).await?;
            let next = if current["origin_approved"] != true {
                origin_challenge(&current)
            } else {
                current["challenge"].clone()
            };
            if next != f.challenge {
                f.revision += 1;
                if next["kind"] == f.challenge["kind"] {
                    f.challenge = next;
                } else {
                    f.state = "continue";
                    f.reason = "ready";
                    f.challenge = Value::Null;
                }
            }
        }
        Ok(f.progress(lang(&h)))
    }
    .await;
    reply(r, &id(), lang(&h), 200)
}
async fn pause(
    State(app): State<App>,
    Path(SitePath { project: p, key: k }): Path<SitePath>,
    h: HeaderMap,
) -> axum::response::Response {
    let r = async {
        let handle = login_task(&app, p, &k, &h).await?;
        preempt(&app, &k).await;
        operate(&app, p, &handle, "pointer_release", json!({})).await?;
        Ok(session(&app, &k).await.lock().await.progress(lang(&h)))
    }
    .await;
    reply(r, &id(), lang(&h), 200)
}
fn origin_challenge(view: &Value) -> Value {
    json!({"kind":"origin","document_id":view["document_id"],"origin":view["origin"]})
}
async fn approve(
    State(app): State<App>,
    Path(SitePath { project: p, key: k }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    let r = async {
        let handle = login_task(&app, p, &k, &h).await?;
        let v = parse(&body)?;
        allowed_fields(&v, &["kind", "document_id", "origin", "approved"])?;
        let s = session(&app, &k).await;
        let mut f = s.lock().await;
        let current = operate(&app, p, &handle, "auth_observe", json!({})).await?;
        let challenge = if current["origin_approved"] == false {
            origin_challenge(&current)
        } else {
            current["challenge"].clone()
        };
        if v["approved"] != true
            || challenge != f.challenge
            || v["kind"] != "origin"
            || current["origin_approved"] != false
            || challenge["kind"] != v["kind"]
            || challenge["document_id"] != v["document_id"]
            || challenge["ref"] != v["ref"]
            || challenge["origin"] != v["origin"]
        {
            return Err(sites::conflict());
        }
        match v["kind"].as_str() {
            Some("origin") if handle["page_id"].is_null() => {
                operate(&app, p, &handle, "auth_grant_origin", v).await?;
            }
            _ => return Err(sites::failed("SITE_ACTION_FORBIDDEN")),
        }
        f.manual = false;
        f.state = "continue";
        f.reason = "ready";
        f.challenge = Value::Null;
        f.revision += 1;
        Ok(f.progress(lang(&h)))
    }
    .await;
    reply(r, &id(), lang(&h), 200)
}
async fn code(
    State(app): State<App>,
    Path(SitePath { project: p, key: k }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    let r = async {
        let handle = login_task(&app, p, &k, &h).await?;
        let v = parse(&body)?;
        allowed_fields(&v, &["document_id", "ref", "value"])?;
        let secret = sites::text(&v, "value", 32)?;
        let s = session(&app, &k).await;
        let mut f = s.lock().await;
        let current = operate(&app, p, &handle, "auth_observe", json!({})).await?;
        if current["origin_approved"] != true
            || f.challenge != current["challenge"]
            || f.challenge["kind"] != "sms"
            || f.challenge["document_id"] != v["document_id"]
            || f.challenge["ref"] != v["ref"]
        {
            return Err(sites::conflict());
        }
        operate(
            &app,
            p,
            &handle,
            "auth_act",
            json!({"document_id":v["document_id"],"ref":v["ref"],"kind":"code","secret":secret}),
        )
        .await?;
        f.state = "continue";
        f.reason = "ready";
        f.challenge = Value::Null;
        f.manual = false;
        f.revision += 1;
        Ok(f.progress(lang(&h)))
    }
    .await;
    reply(r, &id(), lang(&h), 200)
}
async fn step(
    State(app): State<App>,
    Path(SitePath { project: p, key: k }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    let result = async {
        let task = app.repo.session_site_task(p, &k, &cookie(&h)).await?;
        if task["kind"] == "login"
            && task["state"] == "complete"
            && task["result"]["assist_progress"].is_object()
        {
            return Ok(task["result"]["assist_progress"].clone());
        }
        let handle = active_login_handle(&task, &h)?;
        let input = parse(&body)?;
        allowed_fields(&input, &["step_id", "resume"])?;
        let key = sites::text(&input, "step_id", 128)?.to_owned();
        if input.get("resume").is_some_and(|b| !b.is_boolean()) {
            return Err(Error::invalid("resume"));
        }
        let s = session(&app, &k).await;
        let (generation, cancel) = {
            let mut f = s.lock().await;
            if let Some(reply) = f.replies.get(&key) {
                return Ok(reply.clone());
            }
            if f.busy || (f.manual || f.state == "waiting_user") && input["resume"] != true {
                return Ok(f.progress(lang(&h)));
            }
            if f.replies.len() >= 64 {
                f.handoff("limit", Value::Null);
                return Ok(f.progress(lang(&h)));
            }
            if input["resume"] == true {
                f.manual = false;
                f.state = "continue";
                f.reason = "ready";
            }
            f.busy = true;
            f.revision += 1;
            (f.revision, f.cancel.clone())
        };
        let mut flight = StepFlight {
            session: s.clone(),
            revision: generation,
            key: key.clone(),
            language: lang(&h).into(),
            armed: true,
        };
        let outcome = async {
            if input["resume"] == true {
                operate(&app, p, &handle, "pointer_release", json!({})).await?;
            }
            advance(&app, (p, &k), &h, &handle, &s, generation, cancel).await
        }
        .await;
        let mut f = s.lock().await;
        if f.revision == generation {
            f.busy = false;
            if let Err(e) = outcome {
                f.manual = true;
                f.handoff(
                    if e.code == "MODEL_NOT_CONFIGURED" {
                        "model_unconfigured"
                    } else {
                        "uncertain"
                    },
                    Value::Null,
                );
            }
        }
        let progress = f.progress(lang(&h));
        f.replies.insert(key, progress.clone());
        flight.armed = false;
        let complete = f.state == "complete";
        drop(f);
        if complete {
            app.site_jobs.assist.lock().await.remove(&k);
        }
        Ok(progress)
    }
    .await;
    reply(result, &id(), lang(&h), 200)
}
async fn advance(
    app: &App,
    (p, k): (Option<uuid::Uuid>, &str),
    h: &HeaderMap,
    handle: &Value,
    s: &Session,
    generation: u64,
    cancel: CancellationToken,
) -> Result<()> {
    let snap = snapshot(app, p).await?;
    let view = match operate(app, p, handle, "auth_observe", json!({})).await {
        Ok(view) => view,
        Err(error)
            if matches!(
                error.code.as_str(),
                "UPSTREAM_TIMEOUT"
                    | "BROWSER_FAILED"
                    | "SITE_BROWSER_FAILED"
                    | "SITE_AUTH_OBSERVATION_FAILED"
            ) =>
        {
            let mut flow = s.lock().await;
            if flow.revision == generation {
                flow.manual = true;
                flow.handoff("observation_unavailable", Value::Null);
            }
            return Ok(());
        }
        Err(error) => return Err(error),
    };
    let account = app
        .repo
        .visible_site_resource(
            p,
            "accounts",
            handle["account_id"]
                .as_str()
                .ok_or_else(sites::authentication)?,
        )
        .await?;
    let has_username = account["username"].as_str().is_some_and(|s| !s.is_empty());
    let has_password = account["has_secret"] == true;
    let model = &view["model"];
    let controls = model["controls"].as_array().ok_or_else(Error::internal)?;
    let has = |kind: &str| controls.iter().any(|c| c["kind"] == kind);
    let mut request;
    {
        let mut f = s.lock().await;
        if f.revision != generation {
            return Err(Error::cancelled());
        }
        if f.steps >= 16 {
            f.handoff("limit", Value::Null);
            return Ok(());
        }
        if view["origin_approved"] != true {
            f.handoff(
                if handle["page_id"].is_null() {
                    "origin"
                } else {
                    "origin_configuration"
                },
                origin_challenge(&view),
            );
            return Ok(());
        }
        let challenge = &view["challenge"];
        let reason = match challenge["kind"].as_str() {
            Some("captcha") => Some("captcha"),
            Some("unknown") => Some("unknown"),
            Some("qr") => Some("qr"),
            Some("sms") if f.sms > 0 || !has("send_sms") => Some("sms"),
            _ => None,
        };
        if let Some(reason) = reason {
            if reason == "qr" {
                f.qr_seen = true;
            }
            f.handoff(reason, challenge.clone());
            return Ok(());
        }
        if controls.is_empty() && f.password_submits + f.code_submits == 0 && !f.qr_seen {
            f.handoff(
                "unknown",
                json!({"kind":"unknown","document_id":view["document_id"]}),
            );
            return Ok(());
        }
        if f.last_view != *model {
            f.waits = 0;
        }
        f.last_view = model.clone();
        f.state = "continue";
        f.reason = "advanced";
        f.challenge = Value::Null;
        request = json!({"controls":controls,"challenge":model["challenge"],"qr_seen":f.qr_seen,"has_username":has_username,"has_password":has_password,"agreement_ready":challenge["kind"]=="agreement","steps":f.steps,"sms_sent":f.sms,"submitted":f.code_submits+f.password_submits});
    }
    let ctx = ExecutionContext {
        request_id: k.to_owned(),
        ui_language: lang(h).into(),
        cancel,
        deadline: login_deadline(handle, Duration::from_secs(15)),
    };
    let decision = loop {
        let action = app
            .engine
            .login_decision(&snap, handle, &request, &ctx)
            .await?;
        let kind = action["action"].as_str().unwrap_or("");
        if allowed_fields(&action, &["action", "ref"]).is_ok()
            && ((["wait", "finish_check", "handoff"].contains(&kind) && action["ref"].is_null())
                || controls.iter().any(|c| {
                    c["kind"] == kind
                        && kind != "code"
                        && (kind != "agreement"
                            || view["challenge"]["kind"] == "agreement"
                                && view["challenge"]["ref"] == action["ref"])
                        && (!matches!(kind, "submit" | "send_sms")
                            || view["challenge"]["kind"] != "agreement")
                        && (!matches!(kind, "agreement" | "submit" | "send_sms")
                            || action["ref"]
                                .as_str()
                                .is_some_and(|r| view["bindings"][r].is_string()))
                        && (kind != "password" || has_password)
                        && (kind != "username" && kind != "send_sms" || has_username)
                        && (kind != "choose_mode" || c["method"] != "password" || has_password)
                        && c["ref"] == action["ref"]
                        && action["ref"].is_string()
                }))
        {
            break action;
        }
        let mut f = s.lock().await;
        if f.revision != generation || f.corrected {
            return Err(sites::failed("SITE_MODEL_INVALID"));
        }
        f.corrected = true;
        request["correction"] = json!(true);
    };
    let mut f = s.lock().await;
    if f.revision != generation || f.manual {
        return Err(Error::cancelled());
    }
    login_task(app, p, k, h).await?;
    let kind = decision["action"].as_str().unwrap();
    let prior = (f.password_submits, f.code_submits, f.sms, f.last_sms);
    if !f.reserve(kind, has("password")) {
        f.handoff("limit", Value::Null);
        return Ok(());
    }
    match kind {
        "handoff" => f.handoff(
            "unknown",
            json!({"kind":"unknown","document_id":view["document_id"]}),
        ),
        "wait" => {}
        "finish_check" => {
            let identity = account["expected_identity"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or(handle["identity"]["expected"].as_str());
            if let Some(identity) = identity {
                let outcome = app
                    .engine
                    .site_task(
                        "login_finish",
                        json!({"handle":handle,"expected_identity":identity}),
                        snap,
                        ctx,
                    )
                    .await;
                if outcome.response["error"].is_null() {
                    f.state = "complete";
                    f.reason = "complete";
                    let mut data = outcome.response["data"].clone();
                    f.busy = false;
                    data["assist_progress"] = f.progress(lang(h));
                    if !app
                        .repo
                        .site_task_update(p, k, "complete", Some(data), None)
                        .await?
                    {
                        return Err(sites::conflict());
                    }
                    f.state = "complete";
                    f.reason = "complete";
                    app.site_jobs.active.lock().await.remove(k);
                    return Ok(());
                }
            }
            f.handoff(
                "identity",
                json!({"kind":"identity","document_id":view["document_id"]}),
            );
        }
        _ => {
            let mut action =
                json!({"kind":kind,"ref":decision["ref"],"document_id":view["document_id"]});
            if matches!(kind, "agreement" | "submit" | "send_sms") {
                action["terms_proof"] = view["bindings"][decision["ref"].as_str().unwrap()].clone();
            }
            if let Err(e) = operate(app, p, handle, "auth_act", action).await {
                if e.code != "SITE_AUTH_TERMS_CHANGED" {
                    return Err(e);
                }
                // Firefox rejected before sending the click. The next step gets a new receipt.
                (f.password_submits, f.code_submits, f.sms, f.last_sms) = prior;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn attempts_are_reserved_before_dispatch_and_never_refunded_by_handoff() {
        let mut f = Flow::default();
        assert!(f.reserve("submit", true));
        f.preempt();
        assert!(!f.reserve("submit", true));
        assert!(f.reserve("send_sms", false));
        assert!(!f.reserve("send_sms", false));
        f.last_sms = Some(Instant::now() - Duration::from_secs(61));
        assert!(f.reserve("send_sms", false));
        f.last_sms = None;
        assert!(!f.reserve("send_sms", false));
        assert!(f.reserve("wait", false));
        assert!(f.reserve("wait", false));
        assert!(!f.reserve("wait", false));
        f.steps = 16;
        assert!(!f.reserve("username", false));
    }
    #[tokio::test]
    async fn losing_a_step_request_preserves_uncertainty_and_manual_preemption_wins() {
        let s: Session = Default::default();
        {
            let mut f = s.lock().await;
            f.revision = 1;
            f.busy = true;
        }
        let flight = StepFlight {
            session: s.clone(),
            revision: 1,
            key: "step".into(),
            language: "en".into(),
            armed: true,
        };
        drop(flight);
        tokio::task::yield_now().await;
        let mut f = s.lock().await;
        assert_eq!(f.replies["step"]["reason"], "uncertain");
        assert!(f.manual);
        assert!(!f.busy);
        let token = f.cancel.clone();
        let rev = f.revision;
        f.preempt();
        assert!(token.is_cancelled());
        assert!(f.revision > rev);
    }
}
