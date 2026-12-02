use super::*;
use oas_application::engine::{Engine, ExecutionContext};
use oas_domain::{RequestStart, sites};
use std::{
    sync::{Arc, atomic::Ordering},
    time::Duration,
};
use tokio_util::sync::CancellationToken;

struct Active(Arc<tasks::Jobs>);
impl Drop for Active {
    fn drop(&mut self) {
        self.0.repair_active.store(false, Ordering::Release);
    }
}
pub(super) async fn tick(app: App) {
    if app
        .site_jobs
        .repair_active
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let guard = Active(app.site_jobs.clone());
    let job = match app.repo.site_flow_claim().await {
        Ok(Some(job)) => job,
        _ => return,
    };
    tokio::spawn(async move {
        let _guard = guard;
        let key = job["id"].as_str().unwrap_or("").to_owned();
        let owner = job["project_id"]
            .as_str()
            .and_then(|s| uuid::Uuid::parse_str(s).ok());
        let cancel = CancellationToken::new();
        app.site_jobs
            .active
            .lock()
            .await
            .insert(key.clone(), cancel.clone());
        let deadline =
            tokio::time::Instant::now() + Duration::from_secs(sites::TASK_BUDGET_SECONDS);
        let result = run(&app, owner, &key, job["input"].clone(), cancel, deadline).await;
        if let Err(error) = result {
            let error = error.envelope(&key, "zh")["error"].clone();
            let _ = app.repo.site_flow_fail(owner, &key, &error).await;
            let _ = app
                .repo
                .site_task_update(owner, &key, "error", None, Some(error))
                .await;
        }
        app.site_jobs.active.lock().await.remove(&key);
    });
}
async fn run(
    app: &App,
    owner: Option<uuid::Uuid>,
    key: &str,
    input: Value,
    cancel: CancellationToken,
    deadline: tokio::time::Instant,
) -> Result<()> {
    app.repo.site_flow_begin(owner, key).await?;
    let snapshot = app.repo.site_admin_snapshot(owner).await?;
    let mut metadata = snapshot.recording();
    metadata["site_administration"] = json!({"scope":if owner.is_some(){"project"}else{"public"},"project_id":owner,"administrator":"system:site-repair","model_endpoint_id":snapshot.project.model_endpoint_id,"background":true});
    let draft = RequestStart {
        id: key.into(),
        project: owner.map(|p| p.to_string()),
        operation: "site_repair".into(),
        origin: "administrator".into(),
        language: None,
        input: input.clone(),
        started_at: chrono::Utc::now(),
        retention_days: snapshot.retention_days,
        retention_version: snapshot.retention_version,
        snapshot: metadata,
    };
    let start = app.repo.start(&draft).await?;
    let context = ExecutionContext {
        request_id: key.into(),
        ui_language: "zh".into(),
        cancel,
        deadline,
    };
    let engine = Engine {
        transport: app.engine.transport.clone(),
        scheduler: app.scheduler.clone(),
        cache: None,
        background: true,
    };
    let clock = std::time::Instant::now();
    let mut execution = engine.site_task("trial", input, snapshot, context).await;
    super::completion::finish(app, owner, key, &mut execution, "zh").await;
    let record = crate::traces::Record {
        start,
        execution,
        duration: clock.elapsed().as_millis() as u64,
    };
    let _ = app
        .traces
        .send(crate::traces::Message::Record(Box::new(record)))
        .await;
    Ok(())
}
