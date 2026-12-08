use crate::{providers::Providers, repository::Repository};
use oas_application::{BrowserOpen, Transport};
use oas_domain::{
    Snapshot, WorkerNode,
    worker::{WorkerCommand, WorkerRole},
};
use oas_runtime::Scheduler;
use serde_json::{Value, json};
use std::{collections::HashMap, time::Duration};
use tokio_util::sync::CancellationToken;

pub async fn maintain(repo: Repository, providers: Providers, scheduler: Scheduler) {
    let mut tick = tokio::time::interval(Duration::from_secs(2));
    loop {
        tokio::select! {_=scheduler.stopped()=>break,_=tick.tick()=>{}}
        let Ok(proxies) = repo.resources("proxies").await else {
            continue;
        };
        let Ok(rows)=sqlx::query_as::<_,(String,Value)>("SELECT egress_id,body FROM probes p WHERE body->'reachable' IS NOT NULL AND ((egress_id='default_network' AND version=$1) OR EXISTS(SELECT FROM resources r WHERE r.id::text=p.egress_id AND r.version=p.version AND NOT r.archived AND r.body->>'enabled'='true'))").bind(crate::probes::default_version()).fetch_all(&repo.pool).await else{continue};
        let probes = rows.into_iter().collect::<HashMap<_, _>>();
        for inventory in scheduler
            .workers()
            .into_iter()
            .filter(|n| n.role == WorkerRole::Shared)
        {
            for binding in inventory.bindings.iter().filter(|b| b.refresh_due) {
                let snapshot = if let Ok(project) = uuid::Uuid::parse_str(&binding.project_id) {
                    let Ok(snapshot) = repo.site_admin_snapshot(Some(project)).await else {
                        continue;
                    };
                    snapshot
                } else {
                    let Ok(project) = serde_json::from_value(
                        json!({"name":"Browser warmup","search_pools":[],"reader_pools":[]}),
                    ) else {
                        continue;
                    };
                    let mut secrets = HashMap::new();
                    for proxy in &proxies {
                        if let Some(id) = proxy["id"].as_str()
                            && let Ok((_, Some(secret))) = repo.test_snapshot("proxies", id).await
                        {
                            secrets.insert(id.into(), secret);
                        }
                    }
                    Snapshot {
                        site_execution: oas_domain::SiteExecution::Administration {
                            project_id: None,
                        },
                        project,
                        endpoints: vec![],
                        proxies: proxies.clone(),
                        pools: vec![],
                        routes: Value::Null,
                        secrets,
                        probes: probes.clone(),
                        retention_days: 7,
                        retention_version: 1,
                    }
                };
                if let Ok((node, proxy, probe, lease)) =
                    scheduler.warm_slot(&snapshot, &inventory, binding)
                {
                    let job = oas_domain::id();
                    if !warm(
                        &providers,
                        &scheduler,
                        &snapshot,
                        &node,
                        proxy.as_ref(),
                        probe.as_ref(),
                        &job,
                    )
                    .await
                    {
                        scheduler.quarantine(node, job, lease);
                    }
                }
            }
        }
    }
}
#[allow(clippy::too_many_arguments)]
async fn warm(
    providers: &Providers,
    scheduler: &Scheduler,
    snapshot: &Snapshot,
    node: &WorkerNode,
    proxy: Option<&Value>,
    probe: Option<&Value>,
    job: &str,
) -> bool {
    let cancel = CancellationToken::new();
    let _maintenance = scheduler.maintenance(job, cancel.clone());
    let opening = providers.open_browser(BrowserOpen {
        background: true,
        deadline: tokio::time::Instant::now() + Duration::from_secs(20),
        node,
        proxy,
        probe,
        snapshot,
        request: job,
        job,
        cancel: &cancel,
    });
    let opened = tokio::select! {biased;_=cancel.cancelled()=>Err(oas_domain::Error::cancelled()),result=opening=>result};
    let confirmed = opened.is_ok();
    if let Ok(session) = opened {
        scheduler.confirm_slot(node);
        let cmd = WorkerCommand {
            job_id: job.into(),
            request_id: job.into(),
            owner: providers.owner.clone(),
            pod_uid: node.uid.clone(),
            action: "warm".into(),
            deadline_ms: 10000,
            worker_boot: node.boot_id.clone(),
            browser_generation: session["browser_generation"].as_str().unwrap_or("").into(),
            slot: node.grant.clone(),
            url: None,
            query: None,
            language: None,
            time_range: None,
            engine: session["diagnostics"]["search_engine"]
                .as_str()
                .map(str::to_owned),
            count: 0,
            proxy: None,
        };
        let result = tokio::select! {biased;_=cancel.cancelled()=>Err(oas_domain::Error::cancelled()),result=providers.worker(&node.address,&cmd)=>result};
        if let Err(error) = result
            && cmd.engine.as_deref() == Some("google")
            && matches!(
                error.code.as_str(),
                "ENDPOINT_RISK_CONTROL"
                    | "SEARCH_ENGINE_UNAVAILABLE"
                    | "SEARCH_RESULTS_UNAVAILABLE"
                    | "UPSTREAM_TIMEOUT"
            )
        {
            let _ = providers.search_engine_failed(&session, &error.code).await;
        }
    }
    let cleaned = providers
        .cleanup_job(node, job, &providers.owner)
        .await
        .is_ok();
    if cleaned && !confirmed {
        if let Ok(Some(current)) = providers.browser_state(node).await {
            scheduler.reconcile_worker(&current);
        } else {
            return false;
        }
    }
    cleaned
}
