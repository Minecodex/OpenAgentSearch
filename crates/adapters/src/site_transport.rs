use crate::site_authority::SiteAuthority;
use crate::{
    providers::{Providers, decode},
    repository::{db, missing},
};
use oas_application::{SiteInvocation, Transport};
use oas_domain::{Error, Result, sites};
use serde_json::{Value, json};
use std::time::Duration;
use uuid::Uuid;

async fn worker(
    providers: &Providers,
    handle: &Value,
    action: &str,
    input: Value,
    budget: u64,
) -> Result<Value> {
    let execution = budget;
    let request=providers.client.post(format!("{}/internal/site-jobs",handle["node"]["address"].as_str().ok_or_else(Error::internal)?))
        .bearer_auth(&providers.worker_key).timeout(Duration::from_millis(execution.saturating_add(1000)))
        .json(&json!({"job_id":handle["job_id"],"pod_uid":handle["node"]["uid"],"owner":handle["owner"],"action":action,"input":input,"deadline_ms":execution,"browser_generation":handle["browser_generation"].as_str().unwrap_or(""),"worker_boot":handle["node"]["boot_id"],"slot":handle["node"]["grant"]}))
        .send().await.map_err(|error|if error.is_timeout(){sites::failed("UPSTREAM_TIMEOUT")}else{Error::unavailable()})?;
    if !request.status().is_success() {
        let data: Value = request.json().await.unwrap_or(Value::Null);
        return Err(sites::failed(
            data["code"].as_str().unwrap_or("SITE_BROWSER_FAILED"),
        ));
    }
    decode(request).await
}
// Own the account lease before a browser exists and the pending worker job
// afterwards. Dropping a timed-out open must not strand either resource.
struct Opening {
    providers: Providers,
    scheduler: oas_runtime::Scheduler,
    project: Option<Uuid>,
    binding: Value,
    handle: Option<Value>,
    armed: bool,
    dispatched: bool,
}
impl Drop for Opening {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let providers = self.providers.clone();
        let scheduler = self.scheduler.clone();
        let project = self.project;
        let binding = self.binding.clone();
        let handle = self.handle.take();
        let dispatched = self.dispatched;
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move{
                if let Some(handle)=handle{
                    let Ok(node)=serde_json::from_value::<oas_domain::WorkerNode>(handle["node"].clone())else{return};
                    let job=handle["job_id"].as_str().unwrap_or("").to_owned();
                    if !dispatched {
                        let _=sqlx::query("DELETE FROM browser_jobs WHERE id=$1 AND owner=$2").bind(Uuid::parse_str(&job).ok()).bind(&providers.owner).execute(&providers.repo.pool).await;
                        providers.site_leases.lock().await.remove(&job);
                        let _=providers.repo.site_discard(project,&binding,false).await;
                    }else if providers.cleanup_job(&node,&job,&providers.owner).await.is_ok(){
                        if let Ok(Some(current))=providers.browser_state(&node).await {scheduler.reconcile_worker(&current);}
                        providers.site_leases.lock().await.remove(&job);
                        let _=providers.repo.site_discard(project,&binding,false).await;
                    }else{
                        let _=sqlx::query("UPDATE browser_jobs SET body=jsonb_set(body,'{expires_at}','0') WHERE id=$1 AND owner=$2")
                            .bind(Uuid::parse_str(&job).ok()).bind(&providers.owner).execute(&providers.repo.pool).await;
                        if let Some(lease)=providers.site_leases.lock().await.remove(&job){scheduler.quarantine(node,job,lease);}
                    }
                }else{
                    let _=providers.repo.site_discard(project,&binding,false).await;
                }
            });
        }
    }
}
async fn authorize_handle(providers: &Providers, pid: Option<Uuid>, handle: &Value) -> Result<()> {
    if !providers
        .repo
        .site_lease_valid(pid, &handle["binding"])
        .await?
    {
        return Err(sites::authentication());
    }
    if let Some(page_id) = handle["page_id"].as_str() {
        let page = providers
            .repo
            .visible_site_resource(pid, "pages", page_id)
            .await?;
        if page["version"] != handle["page_version"]
            || page["enabled"] != true && handle["administration"] != true
        {
            return Err(sites::conflict());
        }
    }
    Ok(())
}
async fn verify_caller(
    providers: &Providers,
    caller: Option<Uuid>,
    authority: &SiteAuthority,
) -> Result<()> {
    let mut tx = providers.repo.pool.begin().await.map_err(db)?;
    authority.verify(&mut tx, caller).await?;
    tx.commit().await.map_err(db)
}
pub async fn operate(providers: &Providers, call: SiteInvocation<'_>) -> Result<Value> {
    let pid = call.snapshot.site_caller()?;
    let administration = matches!(
        call.snapshot.site_execution,
        oas_domain::SiteExecution::Administration { .. }
    );
    let cleanup =
        call.action == "cancel" || call.action == "close" && call.input["input"]["save"] != true;
    let authority = if cleanup {
        SiteAuthority::default()
    } else {
        let opening =
            (call.action == "open" && call.input["manual"] == true).then_some(call.request);
        let auth = SiteAuthority::for_invocation(
            call.snapshot,
            if opening.is_some() {
                call.input
            } else {
                &call.input["handle"]
            },
            opening,
        )?;
        verify_caller(providers, pid, &auth).await?;
        auth
    };
    let remaining = call
        .deadline
        .saturating_duration_since(tokio::time::Instant::now())
        .as_millis() as u64;
    if call.action == "catalog" {
        return match call.snapshot.site_execution {
            oas_domain::SiteExecution::Business => providers.repo.effective_site_catalog(pid).await,
            oas_domain::SiteExecution::Administration { .. } => {
                providers.repo.execution_site_catalog(pid, false).await
            }
        };
    }
    if call.action == "authorize" {
        providers
            .repo
            .site_check_access(pid, &call.input["access"], true)
            .await?;
        return Ok(json!({"allowed":true}));
    }
    if call.action == "task_progress" {
        if !administration {
            return Err(missing());
        }
        return providers
            .repo
            .site_task_progress(pid, call.request, &call.input["progress"])
            .await;
    }
    if call.action == "flow_load" {
        return providers
            .repo
            .site_flow_load(
                pid,
                call.input["page_id"]
                    .as_str()
                    .ok_or_else(|| Error::invalid("page_id"))?,
                administration,
            )
            .await;
    }
    if call.action == "node_load" {
        return providers
            .repo
            .site_node_load(
                pid,
                call.input["page_id"]
                    .as_str()
                    .ok_or_else(|| Error::invalid("page_id"))?,
                administration,
            )
            .await;
    }
    if call.action == "node_result" {
        return providers.repo.site_node_result(pid, call.input).await;
    }
    if call.action == "flow_failure" && !administration {
        return providers
            .repo
            .site_flow_queue(
                pid,
                call.input["page_id"]
                    .as_str()
                    .ok_or_else(|| Error::invalid("page_id"))?,
                &call.input["page_version"],
                &call.input["flow_version"],
                &call.input["sample"],
                call.input["code"].as_str().unwrap_or("SITE_FLOW_INVALID"),
            )
            .await;
    }
    if call.action == "geo" {
        return providers
            .repo
            .geo_resolve(call.input["address"].as_str().unwrap_or(""))
            .await;
    }
    if call.action == "geo_aliases" {
        return providers
            .repo
            .geo_aliases(
                &call.input["values"],
                call.input["country"].as_str().unwrap_or(""),
            )
            .await;
    }
    if call.action == "open" {
        if !administration && (!call.input["page_id"].is_string() || call.input["manual"] == true) {
            return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
        }
        return open(providers, call, &authority).await;
    }
    let handle = &call.input["handle"];
    if handle["project_id"] != json!(pid)
        || handle["administration"] != administration
        || handle["owner"] != providers.owner
    {
        return Err(missing());
    }
    let close = matches!(call.action, "close" | "cancel");
    if !close
        || call.action == "close"
            && call.input["input"]["save"] == true
            && handle["_creator_session_hash"].is_string()
    {
        authorize_handle(providers, pid, handle).await?;
    }
    let input = call.input["input"].clone();
    if call.action == "node_op" {
        let page = providers
            .repo
            .visible_site_resource(
                pid,
                "pages",
                handle["page_id"]
                    .as_str()
                    .ok_or_else(|| Error::invalid("page_id"))?,
            )
            .await?;
        let mut input = input;
        input["origins"] = page["allowed_origins"].clone();
        return worker(providers, handle, "node_op", input, remaining).await;
    }
    if call.action.starts_with("auth_")
        && (handle["manual"] != true
            || !handle["account_id"].is_string()
            || call.action == "auth_grant_origin" && handle["page_id"].is_string())
    {
        return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
    }
    if call.action == "auth_check" {
        return Ok(json!({"authorized":true}));
    }
    if close {
        let save = call.action == "close" && input["save"] == true;
        let identity = input
            .get("identity")
            .filter(|v| save && v.is_object())
            .cloned();
        if save
            && !providers
                .repo
                .site_lease_valid(pid, &handle["binding"])
                .await?
        {
            let _ = worker(providers, handle, "cancel", json!({}), 3000).await;
            providers
                .site_leases
                .lock()
                .await
                .remove(handle["job_id"].as_str().unwrap_or(""));
            return Err(sites::authentication());
        }
        let value = worker(
            providers,
            handle,
            if call.action == "close" {
                "close"
            } else {
                "cancel"
            },
            json!({"save":save}),
            5000,
        )
        .await?;
        let profile = value
            .get("profile")
            .filter(|v| save && v.is_string())
            .cloned();
        let released = providers
            .repo
            .site_release_authorized(
                pid,
                &handle["binding"],
                profile,
                identity,
                input["expired"] == true,
                &authority,
            )
            .await;
        sqlx::query("DELETE FROM browser_jobs WHERE id=$1 AND owner=$2")
            .bind(
                Uuid::parse_str(handle["job_id"].as_str().unwrap_or(""))
                    .map_err(|_| Error::internal())?,
            )
            .bind(&providers.owner)
            .execute(&providers.repo.pool)
            .await
            .map_err(db)?;
        providers
            .site_leases
            .lock()
            .await
            .remove(handle["job_id"].as_str().unwrap_or(""));
        released?;
        return Ok(json!({"closed":true}));
    }
    let (action, input) = if call.action == "auth_act" {
        if handle["manual"] != true {
            return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
        }
        let mut payload = input;
        let kind = payload["kind"].as_str().unwrap_or("").to_owned();
        if ["username", "password", "submit", "send_sms"].contains(&kind.as_str()) {
            let account_id = handle["account_id"]
                .as_str()
                .ok_or_else(sites::authentication)?;
            let account = providers
                .repo
                .visible_site_resource(pid, "accounts", account_id)
                .await?;
            if kind == "password" {
                let (_, secret) = providers.repo.site_secret(pid, account_id).await?;
                payload["secret"] = secret["password"].clone();
            } else if kind == "username" {
                payload["secret"] = account["username"].clone();
            } else {
                payload["identifier"] = account["username"].clone();
            }
        }
        ("auth_act", payload)
    } else if call.action == "credential" {
        if handle["manual"] != true {
            return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
        }
        let account_id = handle["account_id"]
            .as_str()
            .ok_or_else(sites::authentication)?;
        let (_, secret) = providers.repo.site_secret(pid, account_id).await?;
        let value = if input["field"] == "password" {
            secret["password"].clone()
        } else {
            providers
                .repo
                .visible_site_resource(pid, "accounts", account_id)
                .await?["username"]
                .clone()
        };
        (
            "auth_act",
            json!({"document_id":input["document_id"],"ref":input["ref"],"kind":input["field"],"secret":value}),
        )
    } else {
        (call.action, input)
    };
    if action == "auth_act" {
        verify_caller(providers, pid, &authority).await?;
        authorize_handle(providers, pid, handle).await?;
        if call.cancel.is_cancelled() || tokio::time::Instant::now() >= call.deadline {
            return Err(Error::cancelled());
        }
    }
    let result = tokio::select! {
        _=call.cancel.cancelled()=>Err(Error::cancelled()),
        result=worker(providers,handle,action,input,remaining.max(1))=>result
    };
    let mut value = match result {
        Ok(value) => value,
        Err(error) => {
            if sites::authentication_failure(&error.code) && handle["account_id"].is_string() {
                providers
                    .repo
                    .site_discard(pid, &handle["binding"], true)
                    .await?;
                let mut authentication = sites::authentication();
                authentication.details = Box::new(json!({"cause":error.code}));
                return Err(authentication);
            }
            return Err(error);
        }
    };
    if ["observe", "article", "verify"].contains(&action)
        && let Some(account) = handle["account_id"].as_str()
    {
        let (_, secret) = providers.repo.site_secret(pid, account).await?;
        if let Some(password) = secret["password"].as_str() {
            oas_domain::privacy::redact(&mut value, &[password.to_owned()]);
        }
    }
    Ok(value)
}
async fn open(
    providers: &Providers,
    call: SiteInvocation<'_>,
    authority: &SiteAuthority,
) -> Result<Value> {
    let pid = call.snapshot.site_caller()?;
    let manual = call.input["manual"] == true;
    let page = if let Some(key) = call.input["page_id"].as_str() {
        let page = match call.snapshot.site_execution {
            oas_domain::SiteExecution::Business => {
                providers
                    .repo
                    .visible_site_resource(pid, "pages", key)
                    .await?
            }
            oas_domain::SiteExecution::Administration { .. } => {
                providers.repo.site_resource(pid, "pages", key).await?
            }
        };
        if page["enabled"] != true
            && !matches!(
                call.snapshot.site_execution,
                oas_domain::SiteExecution::Administration { .. }
            )
        {
            return Err(Error::unavailable());
        }
        page
    } else {
        json!({"url":call.input["url"],"account_id":call.input["account_id"],"protected":false,"version":0})
    };
    let base = page["url"].as_str().ok_or_else(|| Error::invalid("url"))?;
    let url = call.input["target_url"].as_str().unwrap_or(base);
    if page["account_id"].is_string()
        && url::Url::parse(url).map_or(true, |u| u.scheme() != "https")
    {
        return Err(Error::invalid("url"));
    }
    if url != base {
        let requested = url::Url::parse(url).map_err(|_| Error::invalid("url"))?;
        let configured = url::Url::parse(base).map_err(|_| Error::invalid("url"))?;
        if requested.origin() != configured.origin() {
            return Err(Error::invalid("url"));
        }
    }
    providers.validate_read_target(url).await?;
    let origin = url::Url::parse(url)
        .map_err(|_| Error::invalid("url"))?
        .origin()
        .ascii_serialization();
    let job = oas_domain::id();
    let lease_ms = if manual {
        900_000
    } else {
        call.deadline
            .saturating_duration_since(tokio::time::Instant::now())
            .as_millis()
            .min(u128::from(oas_domain::request_timeouts::MAX_MS)) as u64
            + 5000
    };
    let binding = if let Some(account) = page["account_id"].as_str().filter(|s| !s.is_empty()) {
        loop {
            match providers
                .repo
                .site_checkout(pid, &origin, account, manual, &job, lease_ms)
                .await
            {
                Ok(binding) => break binding,
                Err(error)
                    if error.code == "SITE_SESSION_BUSY"
                        && (!manual || call.input["automatic_login"] == true)
                        && tokio::time::Instant::now() < call.deadline =>
                {
                    tokio::select! {_=call.cancel.cancelled()=>return Err(Error::cancelled()),_=tokio::time::sleep(Duration::from_millis(25))=>{}}
                }
                Err(error) => return Err(error),
            }
        }
    } else if page["protected"] == true {
        return Err(sites::authentication());
    } else {
        Value::Null
    };
    let safe_binding = json!({"id":binding["id"],"lease_id":binding["lease_id"],"generation":binding["generation"],"administration":matches!(call.snapshot.site_execution,oas_domain::SiteExecution::Administration{..}),"page_id":page["id"],"page_project_id":page["project_id"],"account_project_id":binding["account_project_id"],"page_version":page["version"],"account_id":page["account_id"]});
    let mut opening = Opening {
        providers: providers.clone(),
        scheduler: call.scheduler.clone(),
        project: pid,
        binding: safe_binding.clone(),
        handle: None,
        armed: true,
        dispatched: false,
    };
    let allocation = async {
        let _foreground = call.scheduler.browser_waiter(call.background);
        loop {
            if call.cancel.is_cancelled() {
                return Err(Error::cancelled());
            }
            if tokio::time::Instant::now() >= call.deadline {
                return Err(Error::timeout());
            }
            match call.scheduler.interactive(call.snapshot, call.background) {
                Ok(value) => return Ok(value),
                Err(e)
                    if e.code == "CAPACITY_EXHAUSTED"
                        || e.code == "SERVICE_UNAVAILABLE"
                            && e.details["reason"] == "no_ready_workers" =>
                {
                    tokio::time::sleep(Duration::from_millis(20)).await
                }
                Err(e) => return Err(e),
            }
        }
    }
    .await;
    let (node, mut proxy, _, lease) = match allocation {
        Ok(value) => value,
        Err(error) => {
            providers.repo.site_discard(pid, &binding, false).await?;
            return Err(error);
        }
    };
    if let Some(proxy) = &mut proxy {
        let current = providers
            .repo
            .resource("proxies", proxy["id"].as_str().unwrap_or(""))
            .await?;
        if current["enabled"] != true || current["version"] != proxy["version"] {
            providers.repo.site_discard(pid, &binding, false).await?;
            return Err(Error::unavailable());
        }
        proxy["secret"] = call
            .snapshot
            .secrets
            .get(proxy["id"].as_str().unwrap_or(""))
            .cloned()
            .unwrap_or(Value::Null);
    }
    let mut handle = json!({"job_id":job,"owner":providers.owner,"project_id":pid,"administration":matches!(call.snapshot.site_execution,oas_domain::SiteExecution::Administration{..}),"node":node,"binding":safe_binding,
    "page_id":page["id"],"page_project_id":page["project_id"],"account_project_id":binding["account_project_id"],"page_version":page["version"],"account_id":page["account_id"],"credential_version":binding["credential_version"],
    "identity":binding["identity"],"url":url,"manual":manual,"diagnostics":{
        "job_id":job,"pod_name":node.name,"pod_uid":node.uid,"role":node.role,"slot_id":node.grant.as_ref().map(|g|g.binding.id),"binding_generation":node.grant.as_ref().map(|g|g.binding.generation),"egress_mode":if proxy.is_some(){"proxy"}else{"default_network"},
        "reused_context":binding["profile"].is_string(),"phases":[]
    }});
    if manual && call.input["automatic_login"] == true {
        handle["automatic_login"] = json!(true);
        handle["_task"] = json!(call.request);
    }
    if let Some(proxy) = &proxy {
        for (from, to) in [
            ("id", "proxy_id"),
            ("name", "proxy_name"),
            ("version", "proxy_version"),
            ("scheme", "scheme"),
        ] {
            handle["diagnostics"][to] = proxy[from].clone();
        }
    }
    let ttl_ms = if manual {
        900_000
    } else {
        call.deadline
            .saturating_duration_since(tokio::time::Instant::now())
            .as_millis()
            .min(u128::from(oas_domain::request_timeouts::MAX_MS)) as u64
            + 5000
    };
    opening.handle = Some(handle.clone());
    sqlx::query("INSERT INTO browser_jobs(id,pod_uid,owner,body,state) VALUES($1,$2,$3,$4,'opening')")
        .bind(Uuid::parse_str(&job).unwrap()).bind(&node.uid).bind(&providers.owner)
        .bind(json!({"node":node,"request_id":call.request,"site":true,"site_project":pid,"site_binding":safe_binding,
            "expires_at":chrono::Utc::now().timestamp_millis()+ttl_ms as i64,
            "proxy_id":proxy.as_ref().map(|p|p["id"].clone())}))
        .execute(&providers.repo.pool).await.map_err(db)?;
    providers
        .site_leases
        .lock()
        .await
        .insert(job.clone(), lease);
    verify_caller(providers, pid, authority).await?;
    authorize_handle(providers, pid, &handle).await?;
    if call.cancel.is_cancelled() || tokio::time::Instant::now() >= call.deadline {
        return Err(Error::cancelled());
    }
    opening.dispatched = true;
    if let Some(flag) = call.dispatched {
        flag.store(true, std::sync::atomic::Ordering::Release);
    }
    let result = worker(
        providers,
        &handle,
        "open",
        json!({"url":url,"manual":manual,"archive":!manual && call.input["page_id"].is_string(),"login_origins":page["login_origins"],"profile":binding["profile"],"proxy":proxy,"job_ttl_ms":ttl_ms}),
        call.deadline
            .saturating_duration_since(tokio::time::Instant::now())
            .as_millis() as u64,
    )
    .await;
    match result {
        Ok(mut observation) => {
            handle["browser_generation"] = observation["_browser_generation"].clone();
            handle["diagnostics"]["browser_generation"] =
                observation["_browser_generation"].clone();
            observation
                .as_object_mut()
                .unwrap()
                .remove("_browser_generation");
            call.scheduler.confirm_slot(&node);
            if let Some(password) = binding["secret"]["password"].as_str() {
                oas_domain::privacy::redact(&mut observation, &[password.to_owned()]);
            }
            opening.armed = false;
            Ok(json!({"handle":handle,"observation":observation,"account":binding["account"]}))
        }
        Err(error) => {
            let closed = worker(providers, &handle, "cancel", json!({}), 3000)
                .await
                .is_ok();
            providers
                .repo
                .site_discard(
                    pid,
                    &safe_binding,
                    binding["profile"].is_string() && sites::authentication_failure(&error.code),
                )
                .await?;
            if closed {
                if let Ok(Some(current)) = providers.browser_state(&node).await {
                    call.scheduler.reconcile_worker(&current);
                }
                providers.site_leases.lock().await.remove(&job);
                sqlx::query("DELETE FROM browser_jobs WHERE id=$1 AND owner=$2")
                    .bind(Uuid::parse_str(&job).unwrap())
                    .bind(&providers.owner)
                    .execute(&providers.repo.pool)
                    .await
                    .map_err(db)?;
            } else if let Some(lease) = providers.site_leases.lock().await.remove(&job) {
                call.scheduler.quarantine(node, job, lease);
            }
            opening.armed = false;
            if binding["profile"].is_string() && sites::authentication_failure(&error.code) {
                let mut authentication = sites::authentication();
                authentication.details = Box::new(json!({"cause":error.code}));
                Err(authentication)
            } else {
                Err(error)
            }
        }
    }
}

impl Providers {
    pub async fn site_sweep(&self, scheduler: &oas_runtime::Scheduler) -> Result<()> {
        use sqlx::Row;
        let rows=sqlx::query(r#"SELECT id,owner,body FROM browser_jobs b
            WHERE body->>'site'='true' AND (
                COALESCE((body->>'expires_at')::bigint,0)<$1
                OR EXISTS(SELECT 1 FROM site_tasks t WHERE t.id=(b.body->>'request_id')::uuid AND (t.state IN ('cancelled','expired','error')
                    OR (t.kind='login' AND NOT EXISTS(SELECT 1 FROM sessions c WHERE c.token_hash=t.creator_session_hash AND c.username=t.administrator AND c.expires_at>now()))))
                OR EXISTS(SELECT 1 FROM requests r WHERE r.id=(b.body->>'request_id')::uuid AND r.record->>'status'='cancelled')
                OR (b.body->>'site_project' IS NOT NULL AND NOT EXISTS(
                    SELECT 1 FROM resources caller WHERE caller.id::text=b.body->>'site_project' AND NOT caller.archived))
                OR ((b.body#>>'{site_binding,page_id}') IS NOT NULL AND NOT EXISTS(
                    SELECT 1 FROM site_resources p WHERE p.id::text=(b.body#>>'{site_binding,page_id}')
                    AND (p.project_id IS NULL OR p.project_id::text=b.body->>'site_project') AND p.kind='pages' AND NOT p.archived
                    AND (p.body->>'enabled'='true' OR b.body#>>'{site_binding,administration}'='true') AND p.body->>'version'=(b.body#>>'{site_binding,page_version}')
                    AND (p.body->>'account_id') IS NOT DISTINCT FROM (b.body#>>'{site_binding,account_id}')))
                OR ((b.body#>>'{site_binding,id}') IS NOT NULL AND NOT EXISTS(
                    SELECT 1 FROM site_sessions s JOIN site_resources a ON a.id=s.account_id
                    WHERE s.id::text=(b.body#>>'{site_binding,id}') AND s.lease_id::text=(b.body#>>'{site_binding,lease_id}')
                    AND s.generation::text=(b.body#>>'{site_binding,generation}') AND s.lease_until>now() AND s.lease_project_id::text IS NOT DISTINCT FROM (b.body->>'site_project')
                    AND (a.project_id IS NULL OR a.project_id::text=b.body->>'site_project') AND NOT a.archived
                    AND a.body->>'enabled'='true' AND s.account_version=(a.body->>'credential_version')::bigint)))"#)
            .bind(chrono::Utc::now().timestamp_millis()).fetch_all(&self.repo.pool).await.map_err(db)?;
        for row in rows {
            let body: Value = row.get("body");
            let job = row.get::<Uuid, _>("id").to_string();
            let node: oas_domain::WorkerNode =
                serde_json::from_value(body["node"].clone()).map_err(|_| Error::internal())?;
            if self
                .cleanup_job(&node, &job, &row.get::<String, _>("owner"))
                .await
                .is_ok()
            {
                self.site_leases.lock().await.remove(&job);
                let _ = self
                    .repo
                    .site_discard(
                        body["site_project"]
                            .as_str()
                            .map(Uuid::parse_str)
                            .transpose()
                            .map_err(|_| Error::internal())?,
                        &body["site_binding"],
                        false,
                    )
                    .await;
            } else if let Some(lease) = self.site_leases.lock().await.remove(&job) {
                scheduler.quarantine(node, job, lease);
            }
        }
        Ok(())
    }
}
