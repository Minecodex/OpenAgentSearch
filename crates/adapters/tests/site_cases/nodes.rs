use super::*;

const SOURCE: &str = "module.exports = async function query(ctx,input){await ctx.page.fill('#q',input.term);return {status:'ready'};};";

#[tokio::test]
async fn disabled_query_admission_does_not_revoke_history_but_archival_still_does() {
    let (repo, pid) = fixture().await;
    let owner = Some(uuid::Uuid::parse_str(&pid).unwrap());
    let category = repo
        .site_save(
            owner,
            "categories",
            None,
            json!({"name":"History admission"}),
        )
        .await
        .unwrap();
    let page=repo.site_save(owner,"pages",None,json!({"name":"Stopped query","url":"https://history.example/search","country":"","category_id":category["id"],"fields":[],"enabled":false,"protected":false,"account_id":null})).await.unwrap();
    let access = json!([{"caller_project_id":owner,"page_id":page["id"],"page_project_id":owner,"account_id":null,"page_version":page["version"],"administration":false}]);
    assert!(repo.site_check_access(owner, &access, false).await.is_ok());
    assert_eq!(
        repo.site_check_access(owner, &access, true)
            .await
            .unwrap_err()
            .code,
        "SITE_ACCESS_REVOKED"
    );
    repo.site_archive(
        owner,
        "pages",
        page["id"].as_str().unwrap(),
        page["version"].as_i64().unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(
        repo.site_check_access(owner, &access, false)
            .await
            .unwrap_err()
            .code,
        "SITE_ACCESS_REVOKED"
    );
}

#[tokio::test]
async fn only_current_formal_trial_unlocks_activation_and_replacement_invalidates_it() {
    let (repo, pid) = fixture().await;
    let owner = Some(uuid::Uuid::parse_str(&pid).unwrap());
    let category = repo
        .site_save(owner, "categories", None, json!({"name":"Trial gate"}))
        .await
        .unwrap();
    let mut definition = json!({"name":"Gated page","url":"https://example.org/search","country":"US","category_id":category["id"],"fields":[{"key":"term","label":"Term","type":"text","required":true,"choices":[]}],"protected":false,"account_id":null,"allowed_origins":[],"login_origins":[],"enabled":false});
    let page = repo
        .site_save(owner, "pages", None, definition.clone())
        .await
        .unwrap();
    let key = page["id"].as_str().unwrap();
    let saved=repo.site_node_save(owner,key,json!({"expected_version":page["version"],"source":SOURCE,"authoring_status":"complete",
        "scope":{"operation":"search","entities":"term","time_range":"current","coverage":"current result","limitations":["no history"],"result_identity":["term"]},
        "acceptance_cases":[{"id":"one","query":"Find one","expected":"ready","covers":["variation"]},{"id":"two","query":"Find two","expected":"ready","covers":["paraphrase"]},{"id":"negative","query":"unsupported history","expected":"unsupported","covers":["unsupported"]}]})).await.unwrap();
    assert_eq!(saved["node"]["state"], "pending_trial");
    assert_eq!(saved["node"]["can_enable"], false);
    // Persisted pages may omit an empty origin list. A normal form submission
    // must neither change execution identity nor hide a rejected activation.
    sqlx::query("UPDATE site_resources SET body=body-'login_origins' WHERE id=$1")
        .bind(uuid::Uuid::parse_str(key).unwrap())
        .execute(&repo.pool)
        .await
        .unwrap();
    definition["expected_version"] = saved["version"].clone();
    definition["enabled"] = json!(true);
    let rejected = repo
        .site_save(owner, "pages", Some(key), definition.clone())
        .await
        .unwrap_err();
    assert_eq!(rejected.code, "SITE_NODE_NOT_READY");
    let unchanged = repo.site_resource(owner, "pages", key).await.unwrap();
    assert_eq!(unchanged["version"], saved["version"]);
    assert_eq!(unchanged["node"]["state"], "pending_trial");
    let debug=repo.site_task_create(owner,"trial","tester",json!({"page_id":key,"parameters":{"term":"one"},"_node_execution":true,"_node_page_version":saved["version"]})).await.unwrap();
    let did = debug["id"].as_str().unwrap();
    repo.site_node_begin_trial(owner, key, did, &saved["version"])
        .await
        .unwrap();
    repo.site_task_update(owner,did,"complete",Some(json!({"queries":[{"node":{"status":"ready","contract_valid":true,"sha256":saved["node"]["sha256"]},"result":{"documents":[{}]}}]})),None).await.unwrap();
    assert_eq!(
        repo.site_resource(owner, "pages", key).await.unwrap()["node"]["can_enable"],
        false
    );
    let task=repo.site_task_create(owner,"trial","tester",json!({"page_id":key,"query":"Find one","_node_execution":true,"_node_page_version":saved["version"]})).await.unwrap();
    let task_id = task["id"].as_str().unwrap();
    repo.site_node_begin_trial(owner, key, task_id, &saved["version"])
        .await
        .unwrap();
    repo.site_task_progress(
        owner,
        task_id,
        &json!({"phase":"executing","planned_queries":[{"parameters":{"term":"one"}}]}),
    )
    .await
    .unwrap();
    repo.site_task_progress(owner, task_id, &json!({"phase":"collecting"}))
        .await
        .unwrap();
    let progress: Value = sqlx::query_scalar("SELECT result FROM site_tasks WHERE id=$1")
        .bind(uuid::Uuid::parse_str(task_id).unwrap())
        .fetch_one(&repo.pool)
        .await
        .unwrap();
    assert_eq!(progress["phase"], "collecting");
    assert_eq!(progress["planned_queries"][0]["parameters"]["term"], "one");
    let result = json!({"planning_mode":"natural_language","queries":[{"parameters":{"term":"one"},"verified":true,"node":{"status":"ready","contract_valid":true,"sha256":saved["node"]["sha256"]},"result":{"collection":{"owner":"platform"},"answer":{"supported":true,"empty":false},"documents":[{"text":"matching result","markdown":"matching result","url":"https://example.org/search"}]}}]});
    repo.site_task_update(owner, task_id, "complete", Some(result.clone()), None)
        .await
        .unwrap();
    assert_eq!(
        repo.site_resource(owner, "pages", key).await.unwrap()["node"]["can_enable"],
        false
    );
    for query in ["Find two", "unsupported history", "Find one"] {
        let pending=repo.site_task_create(owner,"trial","tester",json!({"page_id":key,"query":query,"_node_execution":true,"_node_page_version":saved["version"]})).await.unwrap();
        let pending_id = pending["id"].as_str().unwrap();
        repo.site_node_begin_trial(owner, key, pending_id, &saved["version"])
            .await
            .unwrap();
        if query == "unsupported history" {
            repo.site_task_update(
                owner,
                pending_id,
                "error",
                None,
                Some(json!({"code":"SITE_QUERY_UNSUPPORTED"})),
            )
            .await
            .unwrap();
        } else {
            let mut actual = result.clone();
            actual["queries"][0]["parameters"]["term"] =
                json!(if query == "Find two" { "two" } else { "one" });
            repo.site_task_update(owner, pending_id, "complete", Some(actual), None)
                .await
                .unwrap();
        }
    }
    let passed = repo.site_resource(owner, "pages", key).await.unwrap();
    assert_eq!(passed["node"]["state"], "trial_passed");
    assert_eq!(passed["node"]["can_enable"], true);
    assert_eq!(passed["enabled"], false);
    assert!(
        repo.site_task_progress(owner, task_id, &json!({"phase":"answering"}))
            .await
            .is_err()
    );
    let enabled = repo
        .site_save(owner, "pages", Some(key), definition.clone())
        .await
        .unwrap();
    assert_eq!(enabled["enabled"], true);
    assert_eq!(enabled["node"]["can_enable"], true);
    definition["name"] = json!("Renamed display");
    definition["expected_version"] = enabled["version"].clone();
    let renamed = repo
        .site_save(owner, "pages", Some(key), definition.clone())
        .await
        .unwrap();
    assert_eq!(renamed["node"]["can_enable"], true);
    let pending=repo.site_task_create(owner,"trial","tester",json!({"page_id":key,"query":"Find two","_node_execution":true,"_node_page_version":renamed["version"]})).await.unwrap();
    let pending_id = pending["id"].as_str().unwrap();
    repo.site_node_begin_trial(owner, key, pending_id, &renamed["version"])
        .await
        .unwrap();
    let replaced=repo.site_node_save(owner,key,json!({"expected_version":renamed["version"],"source":format!("{SOURCE}\n// replacement")})).await.unwrap();
    repo.site_task_update(
        owner,
        pending_id,
        "complete",
        Some(json!({"queries":[]})),
        None,
    )
    .await
    .unwrap();
    assert_eq!(
        repo.site_resource(owner, "pages", key).await.unwrap()["node"]["can_enable"],
        false
    );
    assert_eq!(replaced["enabled"], false);
}

#[tokio::test]
async fn matching_bundled_upload_adopts_provenance_without_replacing_user_configuration() {
    let (repo, _) = fixture().await;
    let catalog: Value =
        serde_json::from_str(include_str!("../../../../assets/query-nodes/catalog.json")).unwrap();
    let seed = &catalog["pages"][0];
    let category = repo
        .site_save(None, "categories", None, json!({"name":"User category"}))
        .await
        .unwrap();
    let page=repo.site_save(None,"pages",None,json!({"name":"User FRED title","url":seed["url"],"country":seed["country"],"fields":seed["fields"],"category_id":category["id"],"protected":false,"account_id":null,"enabled":false,"allowed_origins":seed["allowed_origins"],"login_origins":[]})).await.unwrap();
    repo.initialize_site_nodes().await.unwrap();
    let current = repo
        .site_resource(None, "pages", page["id"].as_str().unwrap())
        .await
        .unwrap();
    assert_eq!(current["name"], "User FRED title");
    assert!(current["node"].is_null());
    let source = include_str!("../../../../assets/query-nodes/scripts/us_fred.js");
    let saved=repo.site_node_save(None,page["id"].as_str().unwrap(),json!({"source":source,"sdk_version":oas_domain::site_node::SDK_VERSION,"expected_version":current["version"],"description":seed["description"],"requested_outputs":seed["requested_outputs"],"samples":seed["samples"]})).await.unwrap();
    assert_eq!(saved["node"]["builtin"], true);
    assert_eq!(saved["name"], "User FRED title");
    assert_eq!(saved["enabled"], false);
    assert_eq!(saved["category_id"], category["id"]);
}

#[tokio::test]
async fn bundled_nodes_initialize_atomically_once_and_stay_deleted() {
    let (repo, _) = fixture().await;
    let (first, second) = tokio::join!(repo.initialize_site_nodes(), repo.initialize_site_nodes());
    first.unwrap();
    second.unwrap();
    let catalog = repo.site_catalog(None).await.unwrap();
    let pages = catalog["pages"].as_array().unwrap();
    assert_eq!(pages.len(), 9);
    assert!(
        pages
            .iter()
            .all(|p| p["url"] != "https://www.google.com/travel/flights")
    );
    assert_eq!(pages.iter().filter(|p| p["enabled"] == true).count(), 0);
    assert!(
        pages.iter().all(|p| p["node"]["builtin"] == true
            && p["node"]["business_validation"] == "platform_model")
    );
    let flight = pages
        .iter()
        .find(|p| p["url"] == "https://www.csair.com/cn/")
        .unwrap();
    let dates = &flight["node"]["samples"];
    let today = chrono::Utc::now().date_naive();
    assert_eq!(
        dates[0]["departure_date"],
        (today + chrono::Duration::days(6)).to_string()
    );
    assert_eq!(
        dates[1]["departure_date"],
        (today + chrono::Duration::days(7)).to_string()
    );
    let mut page = pages[0].clone();
    let existing = repo
        .site_node(None, page["id"].as_str().unwrap())
        .await
        .unwrap();
    let node = &existing["node"];
    page = repo.site_node_save(None, page["id"].as_str().unwrap(), json!({"source":node["source"],"expected_version":page["version"],"sdk_version":node["sdk_version"],"description":node["description"],"requested_outputs":node["requested_outputs"],"samples":node["samples"],"authoring_status":node["authoring_status"]})).await.unwrap();
    assert_eq!(page["node"]["builtin"], true);
    repo.site_archive(
        None,
        "pages",
        page["id"].as_str().unwrap(),
        page["version"].as_i64().unwrap(),
    )
    .await
    .unwrap();
    repo.initialize_site_nodes().await.unwrap();
    assert_eq!(
        repo.site_catalog(None).await.unwrap()["pages"]
            .as_array()
            .unwrap()
            .len(),
        8
    );
}

#[tokio::test]
async fn node_contract_changes_and_late_results_are_fenced_by_page_version() {
    let (repo, pid) = fixture().await;
    let owner = Some(uuid::Uuid::parse_str(&pid).unwrap());
    let category = repo
        .site_save(
            owner,
            "categories",
            None,
            json!({"name":"Script contracts"}),
        )
        .await
        .unwrap();
    let mut definition = json!({"name":"Script result","url":"https://example.org/search","fields":[{"key":"term","label":"Keyword","type":"text","required":true,"choices":[]}],"country":"US","category_id":category["id"],"enabled":false,"protected":false,"account_id":null,"allowed_origins":[],"login_origins":[]});
    let page = repo
        .site_save(owner, "pages", None, definition.clone())
        .await
        .unwrap();
    let input = json!({"source":SOURCE,"expected_version":page["version"],"sdk_version":oas_domain::site_node::SDK_VERSION,"description":"Keyword search","requested_outputs":["Matching rows"],"samples":[{"term":"one"},{"term":"two"}]});
    let saved = repo
        .site_node_save(owner, page["id"].as_str().unwrap(), input.clone())
        .await
        .unwrap();
    assert_eq!(saved["node"]["state"], "pending_trial");
    assert!(
        repo.site_node_save(owner, page["id"].as_str().unwrap(), input)
            .await
            .is_err()
    );
    let loaded = repo
        .site_node_load(owner, page["id"].as_str().unwrap(), true)
        .await
        .unwrap();
    let request_id = uuid::Uuid::new_v4().to_string();
    repo.site_node_result(owner,&json!({"page_id":page["id"],"page_version":saved["version"],"sha256":loaded["node"]["sha256"],"epoch":loaded["node"]["epoch"],"result":{"status":"error","error":{"code":"TEST_FAILURE"},"request_id":request_id,"details":{"body":"PRIVATE_QUERY_MATERIAL"}}})).await.unwrap();
    let diagnostics = repo
        .site_node(owner, page["id"].as_str().unwrap())
        .await
        .unwrap();
    assert!(!diagnostics.to_string().contains("PRIVATE_QUERY_MATERIAL"));
    assert_eq!(diagnostics["node"]["last_run"]["request_id"], request_id);
    definition["expected_version"] = saved["version"].clone();
    definition["fields"][0]["required"] = json!(false);
    let changed = repo
        .site_save(owner, "pages", page["id"].as_str(), definition)
        .await
        .unwrap();
    assert_eq!(changed["node"]["state"], "stale");
    assert_eq!(changed["enabled"], false);
    assert_eq!(
        repo.site_node_load(owner, page["id"].as_str().unwrap(), true)
            .await
            .unwrap_err()
            .code,
        "SITE_NODE_STALE"
    );
    assert!(repo.site_node_result(owner,&json!({"page_id":page["id"],"page_version":loaded["page_version"],"sha256":loaded["node"]["sha256"],"epoch":loaded["node"]["epoch"],"result":{"status":"ok"}})).await.is_err());
}
