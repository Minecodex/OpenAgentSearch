use super::snapshot;
use crate::{
    BrowserOpen, Invocation, PreparedInvocation, SiteInvocation, Transport,
    engine::{Engine, ExecutionContext, Run},
};
use async_trait::async_trait;
use oas_domain::{Endpoint, Error, Result};
use oas_runtime::Scheduler;
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio_util::sync::CancellationToken;

#[derive(Default)]
struct ProtectedModel {
    checked: CancellationToken,
    revoked: AtomicBool,
    sent: AtomicUsize,
    revoke_in_preflight: bool,
}
#[async_trait]
impl Transport for ProtectedModel {
    async fn site(&self, call: SiteInvocation<'_>) -> Result<Value> {
        assert!(matches!(call.action, "authorize" | "auth_check"));
        self.checked.cancel();
        if self.revoked.load(Ordering::SeqCst) {
            return Err(Error::new(
                "SITE_ACCESS_REVOKED",
                403,
                "授权已撤销。",
                "Access was revoked.",
            ));
        }
        Ok(json!({}))
    }
    async fn validate(&self, _: &Endpoint) -> Result<()> {
        Ok(())
    }
    async fn preflight(
        &self,
        endpoint: &Endpoint,
        task: &str,
        input: &Value,
    ) -> Result<PreparedInvocation> {
        let prepared = crate::prepare(endpoint, task, input).await?;
        if task == "site_login_step" {
            assert!(!input.to_string().contains("private-canary"));
            assert!(
                !prepared
                    .model_request
                    .as_ref()
                    .unwrap()
                    .to_string()
                    .contains("private-canary")
            );
        }
        if self.revoke_in_preflight {
            self.revoked.store(true, Ordering::SeqCst);
        }
        Ok(prepared)
    }
    async fn invoke(&self, call: Invocation<'_>) -> Result<Value> {
        call.dispatch.sent()?;
        self.sent.fetch_add(1, Ordering::SeqCst);
        Ok(json!({"action":{"action":"read"}}))
    }
    async fn open_browser(&self, _: BrowserOpen<'_>) -> Result<Value> {
        unreachable!()
    }
    async fn close_browser(&self, _: &Value) -> Result<()> {
        Ok(())
    }
    async fn risk(&self, _: &str, _: i64) -> Result<()> {
        Ok(())
    }
}

async fn denied_before_dispatch(during_preflight: bool, global_task: bool, stage: &str) {
    let transport = Arc::new(ProtectedModel {
        revoke_in_preflight: during_preflight,
        ..Default::default()
    });
    let engine = Engine {
        transport: transport.clone(),
        scheduler: Scheduler::default(),
        cache: None,
        background: false,
    };
    let mut snapshot = snapshot();
    if global_task {
        snapshot.site_execution = oas_domain::SiteExecution::Administration { project_id: None };
        snapshot.project.id.clear();
    }
    snapshot.secrets.insert(
        "project-auth".into(),
        json!({"api_key":"fixture-request-key"}),
    );
    let endpoint = snapshot
        .endpoints
        .iter_mut()
        .find(|e| e.kind == "model")
        .unwrap();
    endpoint.max_concurrency = 1;
    let endpoint = endpoint.clone();
    let cancel = CancellationToken::new();
    let occupied = if during_preflight {
        None
    } else {
        Some(
            engine
                .scheduler
                .model_permit_class(&endpoint, "occupier", &cancel, false)
                .await
                .unwrap(),
        )
    };
    let context = ExecutionContext {
        request_id: "protected-query".into(),
        ui_language: "en".into(),
        cancel,
        deadline: tokio::time::Instant::now() + Duration::from_secs(3),
    };
    let run = Run::new(&engine, &snapshot, &context);
    if ["site_step", "site_collect", "site_answer"].contains(&stage) {
        run.site_access
        .lock()
        .unwrap()
        .push(json!({"caller_project_id": if global_task { Value::Null } else {json!(snapshot.project.id)}, "page_project_id":null,"account_project_id":null,"page_id":"protected","account_id":"account","credential_version":1}));
    }
    let input = json!({"observation":{"results":[{"ref":"doc:1","text":"private material"}],"regions":[{"ref":"doc:1","text":"private material"}]},"documents":[{"id":"doc:1","text":"private material"}]});
    let pending = run.model(stage, &input);
    tokio::pin!(pending);
    if !during_preflight {
        tokio::select! {
            outcome = &mut pending => panic!("model did not wait for its permit: {:?}",outcome.err().map(|e|e.code)),
            _ = transport.checked.cancelled() => {}
        }
        transport.revoked.store(true, Ordering::SeqCst);
        drop(occupied);
    }
    assert_eq!(pending.await.err().unwrap().code, "SITE_ACCESS_REVOKED");
    assert_eq!(transport.sent.load(Ordering::SeqCst), 0);
}
#[tokio::test]
async fn queued_model_rechecks_site_authorization_before_sending() {
    for stage in ["site_step", "site_collect", "site_answer"] {
        denied_before_dispatch(false, false, stage).await;
    }
}
#[tokio::test]
async fn model_preflight_cannot_outlive_site_authorization() {
    denied_before_dispatch(true, false, "site_step").await;
}
#[tokio::test]
async fn private_login_sanitizes_before_preflight_and_rechecks_the_live_lease_before_dispatch() {
    let source = Arc::new(ProtectedModel {
        revoke_in_preflight: true,
        ..Default::default()
    });
    let engine = Engine {
        transport: source.clone(),
        scheduler: Scheduler::default(),
        cache: None,
        background: false,
    };
    let snap = snapshot();
    let ctx = ExecutionContext {
        request_id: "private-login".into(),
        ui_language: "en".into(),
        cancel: CancellationToken::new(),
        deadline: tokio::time::Instant::now() + Duration::from_secs(3),
    };
    let view = json!({"controls":[{"kind":"username","ref":"doc:1","value":"private-canary"}],"url":"https://private-canary/"});
    assert_eq!(
        engine
            .login_decision(&snap, &json!({"manual":true}), &view, &ctx)
            .await
            .unwrap_err()
            .code,
        "SITE_ACCESS_REVOKED"
    );
    assert_eq!(source.sent.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn queued_public_admin_model_cannot_send_revoked_material() {
    denied_before_dispatch(false, true, "site_step").await;
}

#[tokio::test]
async fn classification_and_planning_recheck_caller_before_first_page_opens() {
    for stage in ["site_understand", "site_plan"] {
        denied_before_dispatch(false, false, stage).await;
    }
}
