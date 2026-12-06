use super::*;
use axum::routing::post;
use oas_application::{SiteInvocation, Transport, engine::ExecutionContext};
use oas_domain::{RequestStart, sites};
use std::time::Duration;
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;
#[path = "assist.rs"]
mod assist;

#[derive(Default)]
pub struct Jobs {
    pub(super) active: Mutex<HashMap<String, CancellationToken>>,
    assist: Mutex<HashMap<String, std::sync::Arc<Mutex<assist::Flow>>>>,
}
pub fn router() -> Router<App> {
    Router::new()
        .merge(assist::router())
        .route("/site-analysis", post(start_analysis))
        .route("/site-login", post(start_login))
        .route("/site-trials", post(start_trial))
        .route("/site-tasks/{task}", get(task).delete(cancel))
        .route("/site-tasks/{task}/confirm", post(confirm))
        .route("/site-tasks/{task}/control", post(control))
        .route("/site-tasks/{task}/frame", get(frame))
        .route("/site-tasks/{task}/observe", get(observe))
        .route("/site-tasks/{task}/finish", post(finish_login))
        .route("/site-tasks/{task}/method", post(accept_method))
}
async fn start_analysis(
    State(app): State<App>,
    Path(SitePath { project, .. }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    start(app, project, h, body, "analysis").await
}
async fn start_login(
    State(app): State<App>,
    Path(SitePath { project, .. }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    start(app, project, h, body, "login").await
}
async fn start_trial(
    State(app): State<App>,
    Path(SitePath { project, .. }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    start(app, project, h, body, "trial").await
}
pub(super) async fn start(
    app: App,
    project: Option<uuid::Uuid>,
    h: HeaderMap,
    body: Bytes,
    kind: &str,
) -> axum::response::Response {
    let result=async {
        let mut input=parse(&body)?;
        oas_domain::validation::allowed_fields(&input,&["page_id","url","account_id","query","parameters","constraints","region","current_time","mode","requested_outputs","relearn","node_source","expected_page_version"])?;
        if kind=="trial" {sites::text(&input,"page_id",128)?;}
        if let Some(source)=input.get("node_source"){
            if kind!="trial"{return Err(Error::invalid("node_source"));}
            let source=source.as_str().ok_or_else(||Error::invalid("node_source"))?.to_owned();
            tokio::task::spawn_blocking(move||oas_domain::site_node::validate_source(&source)).await.map_err(|_|Error::internal())??;
        }
        if input.get("relearn").is_some_and(|v|!v.is_boolean()) {return Err(Error::invalid("relearn"));}
        if input.get("mode").is_some_and(|v|!matches!(v.as_str(),Some("query"|"read"))) {return Err(Error::invalid("mode"));}
        if input.get("requested_outputs").is_some_and(|v|v.as_array().is_none_or(|a|a.len()>64||a.iter().any(|s|s.as_str().is_none_or(|s|s.trim().is_empty()||s.len()>512)))){return Err(Error::invalid("requested_outputs"));}
        if kind=="analysis" && oas_domain::canonical_url(input["url"].as_str().unwrap_or("")).is_none(){return Err(Error::invalid("url"));}
        if kind=="trial" {sites::text(&input,"query",2048)?;}
        if input.get("parameters").is_some_and(|v|!v.is_object()){return Err(Error::invalid("parameters"));}
        if input.get("constraints").is_some_and(|v|!sites::constraints(v)||input["parameters"].as_object().is_some_and(|p|!p.is_empty())&&v.as_object().is_some_and(|c|c.is_empty())){return Err(Error::invalid("constraints"));}
        if input.get("region").is_some_and(|v|v.as_str().is_none_or(|s|s.trim().is_empty()||s.chars().count()>128||s.chars().any(char::is_control))){return Err(Error::invalid("region"));}
        if input.get("current_time").is_some_and(|v|v.as_str().is_none_or(|s|chrono::DateTime::parse_from_rfc3339(s).is_err())){return Err(Error::invalid("current_time"));}
        let who=user(&app,&h).await?;
        let snap=snapshot(&app,project).await?;
        let page=if let Some(key)=input["page_id"].as_str(){Some(app.repo.site_resource(project,"pages",key).await?)}else{None};
        let node_trial=kind=="trial"&&(input["node_source"].is_string()||page.as_ref().is_some_and(|p|p["node"].is_object()));
        if kind=="trial"&&!node_trial{return Err(oas_domain::site_node::failure("SITE_NODE_REQUIRED"));}
        if node_trial&&input.get("mode").is_some_and(|v|v!="query"){return Err(Error::invalid("mode"));}
        if let Some(version)=input.get("expected_page_version") && (!node_trial||page.as_ref().is_none_or(|p|p["version"]!=*version)){return Err(sites::conflict());}
        if node_trial {input["_node_execution"]=json!(true);input["_node_page_version"]=page.as_ref().unwrap()["version"].clone();}
        if let Some(key)=input["account_id"].as_str() {
            app.repo.visible_site_resource(project,"accounts",key).await?;
        }
        let assist_available=snap.project.model_endpoint_id.is_some();
        if kind!="login" && !(node_trial&&input["parameters"].is_object()) && snap.project.model_endpoint_id.is_none(){return Err(Error::new("MODEL_NOT_CONFIGURED",409,"请先为当前资源归属配置生成模型。","Configure a generation model for this resource scope first."));}
        let task=app.repo.create_bound_task(project,kind,&who,input.clone(),Some(&cookie(&h))).await?;
        let key=task["id"].as_str().unwrap().to_owned();
        if node_trial&&!input["node_source"].is_string()&&!input["parameters"].is_object(){
            match app.repo.site_node_begin_trial(project,input["page_id"].as_str().unwrap(),&key,&page.as_ref().unwrap()["version"]).await{
                Ok(epoch)=>input["_node_epoch"]=json!(epoch),
                Err(error)=>{app.repo.site_task_update(project,&key,"error",None,Some(error.envelope(&key,lang(&h))["error"].clone())).await?;return Err(error);}
            }
        }
        if kind=="trial" && !node_trial && let Err(error)=app.repo.site_flow_begin(project,&key).await {
            app.repo.site_task_update(project,&key,"error",None,Some(error.envelope(&key,lang(&h))["error"].clone())).await?;return Err(error);
        }
        let start=if kind=="login"{None}else{
            let mut metadata=snap.recording();
            metadata["site_administration"]=json!({"scope":if project.is_some(){"project"}else{"public"},"project_id":project,"administrator":who,"model_endpoint_id":snap.project.model_endpoint_id});
            let draft=RequestStart{id:key.clone(),project:project.map(|p|p.to_string()),operation:format!("site_{kind}"),origin:"administrator".into(),
                language:None,input:input.clone(),started_at:chrono::Utc::now(),retention_days:snap.retention_days,retention_version:snap.retention_version,snapshot:metadata};
            match app.repo.start(&draft).await {
                Ok(start)=>Some(start),
                Err(error)=>{
                    app.repo.site_task_update(project,&key,"error",None,Some(error.envelope(&key,lang(&h))["error"].clone())).await?;
                    return Err(error);
                }
            }
        };
        let token=CancellationToken::new();
        app.site_jobs.active.lock().await.insert(key.clone(),token.clone());
        let task_kind=kind.to_owned();
        let language=lang(&h).to_owned();
        let app=app.clone();
        tokio::spawn(async move{
            let _=app.repo.site_task_update(project,&key,"running",None,None).await;
            let clock=std::time::Instant::now();
            let deadline=tokio::time::Instant::now()+Duration::from_secs(if task_kind=="login"{45}else if node_trial{120}else{sites::TASK_BUDGET_SECONDS});
            let context=ExecutionContext{request_id:key.clone(),ui_language:language.clone(),cancel:token,deadline};
            let stage=if task_kind=="login"{"login_open"}else{task_kind.as_str()};
            let mut execution=app.engine.site_task(stage,input,snap,context).await;
            let flow_saved=if task_kind=="trial"&&!node_trial{Some(super::completion::finish(&app,project,&key,&mut execution,&language).await)}else{None};
            let response=execution.response.clone();
            let failed=!response["error"].is_null();
            let value=if task_kind=="login" && !failed {Some(json!({"handle":response["data"]["handle"],"account":response["data"]["account"],"assist_available":assist_available,"_access":response["data"]["_access"]}))}else if failed && execution.evidence["site_access"].as_array().is_some_and(|a|!a.is_empty()){Some(json!({"_access":execution.evidence["site_access"]}))}else{response.get("data").filter(|d|!d.is_null()).cloned()};
            let saved=if let Some(saved)=flow_saved{saved}else{app.repo.site_task_update(project,&key,if failed{"error"}else if task_kind=="login"{"waiting_user"}else{"complete"},
                value.clone(),response.get("error").filter(|e|!e.is_null()).cloned()).await.unwrap_or(false)};
            if task_kind=="login" && !saved && let Some(handle)=value.as_ref().and_then(|v|v.get("handle")){let _=operate(&app,project,handle,"cancel",json!({})).await;}
            if let Some(start)=start {
                let record=crate::traces::Record{start,execution,duration:clock.elapsed().as_millis() as u64};
                let _=app.traces.send(crate::traces::Message::Record(Box::new(record))).await;
            }
            if task_kind!="login" || failed {app.site_jobs.active.lock().await.remove(&key);}
        });
        Ok(task_response(task))
    }.await;
    reply(result, &id(), lang(&h), 202)
}
fn task_response(mut task: Value) -> Value {
    if let Some(result) = task["result"].as_object_mut() {
        result.remove("_access");
        if let Some(handle) = result.get_mut("handle") {
            *handle = json!({"job_id":handle["job_id"]});
        }
    }
    task
}
async fn task(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
) -> axum::response::Response {
    reply(
        app.repo
            .session_site_task(project, &key, &cookie(&h))
            .await
            .map(task_response),
        &id(),
        lang(&h),
        200,
    )
}
async fn cancel(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
) -> axum::response::Response {
    let result = async {
        let (task, cleanup) = app
            .repo
            .site_task_cancel(project, &key, &cookie(&h))
            .await?;
        assist::retire(&app, &key).await;
        if task["state"]=="cancelled" && ["trial","repair"].iter().any(|kind|task["kind"]==*kind){let _=app.repo.site_flow_fail(project,&key,&json!({"code":"CANCELLED","message":"查询流程任务已取消 / Workflow task cancelled."})).await;}
        if let Some(token) = app.site_jobs.active.lock().await.remove(&key) {
            token.cancel();
        }
        if let Some(handle) = cleanup {
            let _ = operate(&app, project, &handle, "cancel", json!({})).await;
        }
        Ok(task_response(task))
    }
    .await;
    reply(result, &id(), lang(&h), 200)
}
async fn confirm(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    reply(
        async {
            app.repo
                .site_confirm(project, &key, &user(&app, &h).await?, parse(&body)?)
                .await
        }
        .await,
        &id(),
        lang(&h),
        200,
    )
}
async fn login_task(
    app: &App,
    project: Option<uuid::Uuid>,
    key: &str,
    h: &HeaderMap,
) -> Result<Value> {
    let task = app.repo.session_site_task(project, key, &cookie(h)).await?;
    active_login_handle(&task, h)
}
fn active_login_handle(task: &Value, h: &HeaderMap) -> Result<Value> {
    if task["kind"] != "login" || task["state"] != "waiting_user" {
        return Err(sites::conflict());
    }
    let expires = task["expires_at"]
        .as_str()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .ok_or_else(Error::internal)?;
    if expires.with_timezone(&chrono::Utc) <= chrono::Utc::now() {
        return Err(sites::authentication());
    }
    let mut handle = task["result"]["handle"].clone();
    handle["_creator_session_hash"] = json!(oas_adapters::crypto::hash(&cookie(h)));
    handle["_task"] = task["id"].clone();
    handle["login_expires_at"] = task["expires_at"].clone();
    Ok(handle)
}
fn login_deadline(handle: &Value, limit: Duration) -> tokio::time::Instant {
    let remaining = handle["login_expires_at"]
        .as_str()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .map(|t| {
            (t.with_timezone(&chrono::Utc) - chrono::Utc::now())
                .to_std()
                .unwrap_or_default()
        })
        .unwrap_or(limit);
    tokio::time::Instant::now() + limit.min(remaining)
}
async fn operate(
    app: &App,
    project: Option<uuid::Uuid>,
    handle: &Value,
    action: &str,
    input: Value,
) -> Result<Value> {
    let snapshot = snapshot(app, project).await?;
    let cancel = CancellationToken::new();
    app.providers
        .site(SiteInvocation {
            background: false,
            dispatched: None,
            action,
            input: &json!({"handle":handle,"input":input}),
            snapshot: &snapshot,
            scheduler: &app.scheduler,
            request: handle["job_id"].as_str().unwrap_or("site"),
            deadline: login_deadline(handle, Duration::from_secs(10)),
            cancel: &cancel,
        })
        .await
}
async fn frame(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
) -> axum::response::Response {
    reply(
        async {
            let handle = login_task(&app, project, &key, &h).await?;
            let mut frame = operate(&app, project, &handle, "frame", json!({})).await?;
            frame["viewport"] =
                json!({"width":frame["viewport"]["width"],"height":frame["viewport"]["height"]});
            Ok(frame)
        }
        .await,
        &id(),
        lang(&h),
        200,
    )
}
async fn observe(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
) -> axum::response::Response {
    reply(
        async {
            let handle = login_task(&app, project, &key, &h).await?;
            operate(&app, project, &handle, "observe", json!({"auth":true})).await
        }
        .await,
        &id(),
        lang(&h),
        200,
    )
}
async fn control(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    reply(
        async {
            let handle = login_task(&app, project, &key, &h).await?;
            let mut input = parse(&body)?;
            assist::preempt(&app, &key).await;
            let action = if input["credential_ref"].is_string() {
                input["field"] = input["credential_ref"].clone();
                if !["username", "password"].contains(&input["field"].as_str().unwrap_or("")) {
                    return Err(Error::invalid("credential_ref"));
                }
                input["action"] = json!({"action":"credential","ref":input["ref"]});
                "credential"
            } else {
                "input"
            };
            operate(&app, project, &handle, action, input).await
        }
        .await,
        &id(),
        lang(&h),
        200,
    )
}
async fn finish_login(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    let result = async {
        let handle = login_task(&app, project, &key, &h).await?;
        assist::preempt(&app, &key).await;
        let mut input = parse(&body)?;
        input["handle"] = handle;
        let account = app
            .repo
            .visible_site_resource(
                project,
                "accounts",
                input["handle"]["account_id"]
                    .as_str()
                    .ok_or_else(sites::authentication)?,
            )
            .await?;
        if account["expected_identity"]
            .as_str()
            .is_some_and(|s| !s.is_empty())
            && account["expected_identity"] != input["expected_identity"]
        {
            return Err(Error::invalid("expected_identity"));
        }
        let snap = snapshot(&app, project).await?;
        let execution = app
            .engine
            .site_task(
                "login_finish",
                input,
                snap,
                ExecutionContext {
                    request_id: id(),
                    ui_language: lang(&h).into(),
                    cancel: app
                        .site_jobs
                        .active
                        .lock()
                        .await
                        .get(&key)
                        .cloned()
                        .ok_or_else(sites::authentication)?,
                    deadline: tokio::time::Instant::now() + Duration::from_secs(15),
                },
            )
            .await;
        if !execution.response["error"].is_null() {
            return Err(Error::new(
                "SITE_IDENTITY_UNVERIFIED",
                409,
                "请确认当前账号身份，并在目标网站打开受保护资源。",
                "Verify the signed-in identity and open the protected resource on the target site.",
            ));
        }
        if !app
            .repo
            .site_task_update(
                project,
                &key,
                "complete",
                Some(execution.response["data"].clone()),
                None,
            )
            .await?
        {
            return Err(sites::conflict());
        }
        app.site_jobs.active.lock().await.remove(&key);
        assist::retire(&app, &key).await;
        Ok(execution.response["data"].clone())
    }
    .await;
    reply(result, &id(), lang(&h), 200)
}
async fn accept_method(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
) -> axum::response::Response {
    let result = async {
        let task = app
            .repo
            .session_site_task(project, &key, &cookie(&h))
            .await?;
        if task["kind"] != "trial"
            || task["state"] != "complete"
            || !sites::method_eligible(&task["result"])
        {
            return Err(sites::conflict());
        }
        app.repo.site_accept_method(project, &task).await
    }
    .await;
    reply(result, &id(), lang(&h), 200)
}
pub async fn supervise(app: App) {
    loop {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let expired=sqlx::query_scalar::<_,uuid::Uuid>("SELECT id FROM site_tasks WHERE expires_at<=now() AND state IN ('pending','running','waiting_user')")
            .fetch_all(&app.repo.pool).await.unwrap_or_default();
        for key in expired {
            assist::retire(&app, &key.to_string()).await;
            if let Some(cancel) = app.site_jobs.active.lock().await.remove(&key.to_string()) {
                cancel.cancel();
            }
            let row=sqlx::query_as::<_,(Option<uuid::Uuid>,Option<Value>)>("UPDATE site_tasks SET state='expired',updated_at=now() WHERE id=$1 AND state IN ('pending','running','waiting_user') AND expires_at<=now() RETURNING project_id,result")
                .bind(key).fetch_optional(&app.repo.pool).await.ok().flatten();
            if let Some((pid, Some(value))) = row
                && value["handle"].is_object()
            {
                let _ = operate(&app, pid, &value["handle"], "cancel", json!({})).await;
            }
            let _ = app.repo.site_flow_expire(&key.to_string()).await;
        }
        let _ = app.providers.site_sweep(&app.scheduler).await;
        let _ = app.repo.recover_site_node_trials().await;
    }
}
