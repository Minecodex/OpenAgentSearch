use super::*;

async fn ready_workflow() -> (Repository, Option<uuid::Uuid>, Value, Value) {
    let (repo, pid) = fixture().await;
    let owner = Some(uuid::Uuid::parse_str(&pid).unwrap());
    let category = repo
        .site_save(owner, "categories", None, json!({"name":"Ready workflow"}))
        .await
        .unwrap();
    let page = repo.site_save(owner,"pages",None,json!({"name":"Weather","url":"https://weather.example/query","category_id":category["id"],"fields":[],"enabled":false})).await.unwrap();
    let task = learning_task(&repo, owner, &page).await;
    let recipes = json!([{"version":1,"definition":oas_domain::site_flow::definition(&page),"mode":"read","parameter_keys":[],"constraint_keys":[],"requested_outputs":[],"steps":[],"facts":[],"content":[]}]);
    repo.site_flow_publish(
        owner,
        &task,
        oas_adapters::FlowPublication {
            superseded: &Value::Null,
            recipes: &recipes,
            sample: &json!({"query":"weather"}),
            access: &json!([]),
            result: &json!({"verified":true}),
            attempts: 1,
        },
    )
    .await
    .unwrap();
    let page = repo
        .site_resource(owner, "pages", page["id"].as_str().unwrap())
        .await
        .unwrap();
    (repo, owner, page, recipes)
}

async fn learning_task(repo: &Repository, owner: Option<uuid::Uuid>, page: &Value) -> String {
    let task = repo
        .site_task_create(
            owner,
            "trial",
            "flow-test",
            json!({"page_id":page["id"],"query":"weather"}),
        )
        .await
        .unwrap();
    let task = task["id"].as_str().unwrap();
    repo.site_flow_begin(owner, task).await.unwrap();
    repo.site_task_update(owner, task, "running", None, None)
        .await
        .unwrap();
    task.into()
}

#[tokio::test]
async fn verified_replacement_retires_only_the_obsolete_programs_in_the_publication() {
    let (repo, owner, page, initial) = ready_workflow().await;
    let mut alternate = initial[0].clone();
    alternate["content"] = json!([{"tag":"table","path":"table#other"}]);
    let mut replacement = initial[0].clone();
    replacement["content"] = json!([{"tag":"ul","path":"ul#current"}]);
    for (recipe, superseded) in [
        (&alternate, json!([])),
        (
            &replacement,
            json!([oas_domain::site_flow::program_id(&initial[0])]),
        ),
    ] {
        let task = learning_task(&repo, owner, &page).await;
        repo.site_flow_publish(
            owner,
            &task,
            oas_adapters::FlowPublication {
                recipes: &json!([recipe]),
                superseded: &superseded,
                sample: &json!({}),
                access: &json!([]),
                result: &json!({"verified":true}),
                attempts: 1,
            },
        )
        .await
        .unwrap();
    }
    let loaded = repo
        .site_flow_load(owner, page["id"].as_str().unwrap(), true)
        .await
        .unwrap();
    assert_eq!(loaded["recipes"], json!([replacement, alternate]));
}

#[tokio::test]
async fn repair_registration_does_not_lock_the_page_while_waiting_for_delivery_authorization() {
    use std::time::Duration;
    let (repo, owner, page, _) = ready_workflow().await;
    let mut delivery = repo.pool.begin().await.unwrap();
    let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
        .fetch_one(&mut *delivery)
        .await
        .unwrap();
    sqlx::query("SELECT id FROM resources WHERE id=$1 FOR UPDATE")
        .bind(owner)
        .execute(&mut *delivery)
        .await
        .unwrap();
    let queue_repo = repo.clone();
    let queued_page = page.clone();
    let worker = tokio::spawn(async move {
        queue_repo
            .site_flow_queue(
                owner,
                queued_page["id"].as_str().unwrap(),
                &queued_page["version"],
                &queued_page["flow"]["version"],
                &json!({"query":"weather"}),
                "REQUEST_TIMEOUT",
            )
            .await
    });
    // Wait for a real blocked backend, not an assumed task scheduling delay.
    let blocked = tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let waiting: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_stat_activity a WHERE $1=ANY(pg_blocking_pids(a.pid)))")
                .bind(pid).fetch_one(&repo.pool).await.unwrap();
            if waiting { break; }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }).await;
    let acquired = if blocked.is_ok() {
        Some(
            sqlx::query("SELECT id FROM site_resources WHERE id=$1 FOR SHARE NOWAIT")
                .bind(uuid::Uuid::parse_str(page["id"].as_str().unwrap()).unwrap())
                .execute(&mut *delivery)
                .await,
        )
    } else {
        None
    };
    // Always release the foreground lock before asserting or joining repair.
    delivery.rollback().await.unwrap();
    let queued = tokio::time::timeout(Duration::from_secs(3), worker)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    blocked.unwrap();
    acquired
        .unwrap()
        .expect("a waiting repair must not hold a page needed for result delivery");
    assert_eq!(queued["queued"], true);
    let key = page["id"].as_str().unwrap();
    assert_eq!(
        repo.site_resource(owner, "pages", key).await.unwrap()["flow"]["state"],
        "repairing"
    );
    assert_eq!(
        repo.site_flow_queue(
            owner,
            key,
            &page["version"],
            &page["flow"]["version"],
            &json!({}),
            "REQUEST_TIMEOUT"
        )
        .await
        .unwrap()["queued"],
        false
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM site_tasks WHERE kind='repair' AND state='pending' AND body->>'page_id'=$1")
        .bind(key).fetch_one(&repo.pool).await.unwrap();
    assert_eq!(count, 1);
    repo.close().await;
}

#[tokio::test]
async fn archived_projects_cannot_start_publish_or_queue_workflows_but_failure_cleanup_remains_valid()
 {
    let (repo, owner, page, recipes) = ready_workflow().await;
    let task = learning_task(&repo, owner, &page).await;
    repo.archive("projects", &owner.unwrap().to_string(), 1)
        .await
        .unwrap();
    assert_eq!(
        repo.site_flow_begin(owner, &task).await.unwrap_err().code,
        "NOT_FOUND"
    );
    assert_eq!(
        repo.site_flow_publish(
            owner,
            &task,
            oas_adapters::FlowPublication {
                superseded: &Value::Null,
                recipes: &recipes,
                sample: &json!({}),
                access: &json!([]),
                result: &json!({"verified":true}),
                attempts: 1
            }
        )
        .await
        .unwrap_err()
        .code,
        "NOT_FOUND"
    );
    assert_eq!(
        repo.site_flow_queue(
            owner,
            page["id"].as_str().unwrap(),
            &page["version"],
            &page["flow"]["version"],
            &json!({}),
            "REQUEST_TIMEOUT"
        )
        .await
        .unwrap_err()
        .code,
        "NOT_FOUND"
    );
    repo.site_flow_fail(owner, &task, &json!({"code":"SITE_ACCESS_REVOKED"}))
        .await
        .unwrap();
    let state: String =
        sqlx::query_scalar("SELECT body#>>'{_flow,state}' FROM site_resources WHERE id=$1")
            .bind(uuid::Uuid::parse_str(page["id"].as_str().unwrap()).unwrap())
            .fetch_one(&repo.pool)
            .await
            .unwrap();
    assert_eq!(state, "blocked");
    repo.close().await;
}

#[tokio::test]
async fn workflows_gate_activation_deduplicate_repairs_and_fence_late_publication() {
    let (repo, pid) = fixture().await;
    let owner = Some(uuid::Uuid::parse_str(&pid).unwrap());
    let category = repo
        .site_save(
            owner,
            "categories",
            None,
            json!({"name":"Workflow test","description":"Weather"}),
        )
        .await
        .unwrap();
    let definition = json!({"name":"Weather","url":"https://weather.example/query","category_id":category["id"],"country":"CN","fields":[],"account_id":null,"protected":false,"enabled":true});
    let page = repo
        .site_save(owner, "pages", None, definition.clone())
        .await
        .unwrap();
    let key = page["id"].as_str().unwrap();
    assert_eq!(page["enabled"], false);
    assert_eq!(page["flow"]["state"], "unverified");
    assert!(page.get("_flow").is_none());
    let mut enable = definition.clone();
    enable["expected_version"] = page["version"].clone();
    assert_eq!(
        repo.site_save(owner, "pages", Some(key), enable)
            .await
            .unwrap_err()
            .code,
        "SITE_NODE_REQUIRED"
    );
    let task = repo
        .site_task_create(
            owner,
            "trial",
            "flow-test",
            json!({"page_id":key,"query":"weather"}),
        )
        .await
        .unwrap();
    let tid = task["id"].as_str().unwrap();
    repo.site_flow_begin(owner, tid).await.unwrap();
    repo.site_task_update(owner, tid, "running", None, None)
        .await
        .unwrap();
    let raw: Value = sqlx::query_scalar("SELECT body FROM site_resources WHERE id=$1")
        .bind(uuid::Uuid::parse_str(key).unwrap())
        .fetch_one(&repo.pool)
        .await
        .unwrap();
    let recipes = json!([{"version":1,"definition":oas_domain::site_flow::definition(&raw),"mode":"read","parameter_keys":[],"constraint_keys":[],"requested_outputs":[],"steps":[],"facts":[],"content":[]}]);
    repo.site_flow_publish(
        owner,
        tid,
        oas_adapters::FlowPublication {
            superseded: &Value::Null,
            recipes: &recipes,
            sample: &json!({"query":"weather"}),
            access: &json!([]),
            result: &json!({"verified":true}),
            attempts: 1,
        },
    )
    .await
    .unwrap();
    repo.site_task_update(owner, tid, "complete", Some(json!({})), None)
        .await
        .unwrap();
    let active = repo.site_resource(owner, "pages", key).await.unwrap();
    assert_eq!(active["enabled"], false);
    assert_eq!(
        repo.site_task(owner, tid, "flow-test").await.unwrap()["state"],
        "complete"
    );
    repo.site_flow_fail(owner, tid, &json!({"code":"CANCELLED"}))
        .await
        .unwrap();
    assert_eq!(
        repo.site_resource(owner, "pages", key).await.unwrap()["enabled"],
        false
    );
    assert_eq!(
        repo.site_flow_queue(
            owner,
            key,
            &active["version"],
            &json!(0),
            &json!({}),
            "SITE_FLOW_INVALID"
        )
        .await
        .unwrap()["queued"],
        false,
        "a failure from another workflow generation cannot suspend a newer ready workflow"
    );
    let queued = repo
        .site_flow_queue(
            owner,
            key,
            &active["version"],
            &active["flow"]["version"],
            &json!({"query":"weather","parameters":{}}),
            "SITE_FLOW_INVALID",
        )
        .await
        .unwrap();
    assert_eq!(queued["queued"], true);
    assert_eq!(
        repo.site_flow_queue(
            owner,
            key,
            &active["version"],
            &active["flow"]["version"],
            &json!({}),
            "SITE_FLOW_INVALID"
        )
        .await
        .unwrap()["queued"],
        false
    );
    assert_eq!(
        repo.site_resource(owner, "pages", key).await.unwrap()["enabled"],
        false
    );
    let repair = repo.site_flow_claim().await.unwrap().unwrap();
    let rid = repair["id"].as_str().unwrap();
    let seconds: f64 = sqlx::query_scalar(
        "SELECT extract(epoch FROM expires_at-now())::double precision FROM site_tasks WHERE id=$1",
    )
    .bind(uuid::Uuid::parse_str(rid).unwrap())
    .fetch_one(&repo.pool)
    .await
    .unwrap();
    assert!(
        seconds > 350.0 && seconds <= 360.0,
        "repair execution expiry was truncated: {seconds}"
    );
    repo.site_flow_begin(owner, rid).await.unwrap();
    let mut disabled = definition;
    disabled["expected_version"] = active["version"].clone();
    disabled["enabled"] = json!(false);
    let disabled = repo
        .site_save(owner, "pages", Some(key), disabled)
        .await
        .unwrap();
    assert_eq!(
        repo.site_flow_publish(
            owner,
            rid,
            oas_adapters::FlowPublication {
                superseded: &Value::Null,
                recipes: &recipes,
                sample: &json!({}),
                access: &json!([]),
                result: &json!({"verified":true}),
                attempts: 1
            }
        )
        .await
        .unwrap_err()
        .code,
        "VERSION_CONFLICT"
    );
    repo.site_flow_fail(owner, rid, &json!({"code":"SITE_FLOW_INVALID"}))
        .await
        .unwrap();
    let latest = repo.site_resource(owner, "pages", key).await.unwrap();
    assert_eq!(latest["enabled"], false);
    assert_eq!(latest["version"], disabled["version"]);
    repo.close().await;
}
