#![cfg(feature = "database-tests")]
use oas_adapters::repository::Repository;
use oas_domain::{BROWSER_READER, BROWSER_SEARCH, id};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
#[path = "site_cases/dispatch.rs"]
mod dispatch;
#[path = "site_cases/flows.rs"]
mod flows;
#[path = "site_cases/history.rs"]
mod history;
#[path = "site_cases/migration.rs"]
mod migration;
#[path = "site_cases/model.rs"]
mod model;
#[path = "site_cases/nodes.rs"]
mod nodes;
#[path = "site_cases/scopes.rs"]
mod scopes;

// Authorization tests start from a known approved execution. Publication itself
// is covered by nodes::only_current_formal_trial_unlocks_activation_and_replacement_invalidates_it.
async fn approve_fixture_page(repo: &Repository, owner: Option<uuid::Uuid>, page: &Value) -> Value {
    let key = page["id"].as_str().unwrap();
    let saved=repo.site_node_save(owner,key,json!({"source":"module.exports=async function query(){return {status:'ready'};};","expected_version":page["version"],
        "scope":{"operation":"read","entities":"authorized fixture","time_range":"current","coverage":"fixed page","limitations":["no mutations"],"result_identity":["material"]},
        "acceptance_cases":[{"id":"a","query":"Read authorized fixture material","expected":"ready","covers":["variation"]},{"id":"b","query":"Summarize the authorized page","expected":"ready","covers":["paraphrase"]},{"id":"n","query":"Change the account","expected":"unsupported","covers":["unsupported"]}]})).await.unwrap();
    for question in [
        "Read authorized fixture material",
        "Summarize the authorized page",
        "Change the account",
        "Read authorized fixture material",
    ] {
        let task=repo.site_task_create(owner,"trial","fixture-executor",json!({"page_id":key,"query":question,"_node_execution":true,"_node_page_version":saved["version"]})).await.unwrap();
        let tid = task["id"].as_str().unwrap();
        repo.site_node_begin_trial(owner, key, tid, &saved["version"])
            .await
            .unwrap();
        if question == "Change the account" {
            repo.site_task_update(
                owner,
                tid,
                "error",
                None,
                Some(json!({"code":"SITE_QUERY_UNSUPPORTED"})),
            )
            .await
            .unwrap();
        } else {
            repo.site_task_update(owner,tid,"complete",Some(json!({"planning_mode":"natural_language","queries":[{"parameters":{},"verified":true,"node":{"status":"ready","contract_valid":true,"sha256":saved["node"]["sha256"]},"result":{"collection":{"owner":"platform"},"answer":{"supported":true,"empty":false},"documents":[{"text":"Authorized fixture material","markdown":"Authorized fixture material","url":page["url"]}]}}]})),None).await.unwrap();
        }
    }
    let mut input = json!({"enabled":true,"expected_version":saved["version"]});
    for field in [
        "name",
        "url",
        "country",
        "fields",
        "category_id",
        "account_id",
        "protected",
        "allowed_origins",
        "login_origins",
    ] {
        input[field] = saved[field].clone();
    }
    repo.site_save(owner, "pages", Some(key), input)
        .await
        .unwrap()
}

#[tokio::test]
async fn project_session_lease_covers_the_longest_request_and_revocation_still_fences_it() {
    let (repo, project_id) = fixture().await;
    let project = Some(uuid::Uuid::parse_str(&project_id).unwrap());
    let account = repo
        .site_save(
            project,
            "accounts",
            None,
            json!({"name":"Request lease","username":"member","enabled":true}),
        )
        .await
        .unwrap();
    let account_id = account["id"].as_str().unwrap();
    let initial = repo
        .site_checkout(
            project,
            "https://weather.example",
            account_id,
            true,
            &id(),
            50000,
        )
        .await
        .unwrap();
    repo.site_release(
        project,
        &initial,
        Some(json!("authenticated-profile")),
        Some(json!({"selector":"#identity","expected":"member"})),
        false,
    )
    .await
    .unwrap();
    let budget = oas_domain::request_timeouts::MAX_MS + oas_domain::request_timeouts::JOB_GRACE_MS;
    let active = repo
        .site_checkout(
            project,
            "https://weather.example",
            account_id,
            false,
            &id(),
            budget,
        )
        .await
        .unwrap();
    let remaining: f64 = sqlx::query_scalar(
        "SELECT EXTRACT(EPOCH FROM lease_until-now())::double precision FROM site_sessions WHERE id=$1")
        .bind(uuid::Uuid::parse_str(active["id"].as_str().unwrap()).unwrap())
        .fetch_one(&repo.pool).await.unwrap();
    assert!(remaining > 3590.0 && remaining <= 3605.0);
    assert!(repo.site_lease_valid(project, &active).await.unwrap());
    repo.site_save(
        project,
        "accounts",
        Some(account_id),
        json!({"name":"Request lease","username":"member","enabled":false,
            "expected_version":account["version"],"secret_action":"keep"}),
    )
    .await
    .unwrap();
    assert!(!repo.site_lease_valid(project, &active).await.unwrap());
}

#[tokio::test]
async fn failed_task_evidence_is_unreadable_after_credential_revocation() {
    let (repo, project_id) = fixture().await;
    let project = Some(uuid::Uuid::parse_str(&project_id).unwrap());
    let account = repo
        .site_save(
            project,
            "accounts",
            None,
            json!({"name":"Task scope","username":"member","enabled":true}),
        )
        .await
        .unwrap();
    let category = repo
        .site_save(project, "categories", None, json!({"name":"Task scope"}))
        .await
        .unwrap();
    let page=repo.site_save(project,"pages",None,json!({"name":"Private source","url":"https://weather.example/search","category_id":category["id"],"fields":[],"country":"","protected":true,"account_id":account["id"],"enabled":true})).await.unwrap();
    let page = approve_fixture_page(&repo, project, &page).await;
    let task = repo
        .site_task_create(
            project,
            "trial",
            "site-storage",
            json!({"page_id":page["id"],"query":"private weather"}),
        )
        .await
        .unwrap();
    let key = task["id"].as_str().unwrap();
    let access = json!([{"page_id":page["id"],"page_version":page["version"],"account_id":account["id"],"credential_version":account["credential_version"]}]);
    repo.site_task_update(
        project,
        key,
        "error",
        Some(json!({"_access":access})),
        Some(json!({"code":"SITE_CONDITION_MISMATCH","details":{"observed":"private report"}})),
    )
    .await
    .unwrap();
    assert_eq!(
        repo.site_task(project, key, "site-storage").await.unwrap()["error"]["details"]["observed"],
        "private report"
    );
    repo.site_save(project,"accounts",account["id"].as_str(),json!({"name":"Task scope","username":"member","enabled":true,"expected_version":account["version"],"secret_action":"replace","secret":{"password":"rotated"}})).await.unwrap();
    assert_eq!(
        repo.site_task(project, key, "site-storage")
            .await
            .unwrap_err()
            .code,
        "SITE_ACCESS_REVOKED"
    );
}

async fn isolated_repo() -> Repository {
    let url = std::env::var("OAS_TEST_DATABASE_URL").expect("owned disposable acceptance database");
    let parsed = url::Url::parse(&url).unwrap();
    assert!(parsed.host_str().unwrap().starts_with("oas-local-"));
    assert!(parsed.host_str().unwrap().ends_with("-db"));
    let control = Repository::connect(url.parse().unwrap(), &"01".repeat(32))
        .await
        .unwrap();
    let schema = format!("oas_sites_{}", uuid::Uuid::new_v4().simple());
    sqlx::query(&format!("CREATE SCHEMA {schema}"))
        .execute(&control.pool)
        .await
        .unwrap();
    control.close().await;
    let options = url
        .parse::<sqlx::postgres::PgConnectOptions>()
        .unwrap()
        .options([("search_path", schema.as_str())]);
    Repository::connect(options, &"01".repeat(32))
        .await
        .unwrap()
}

async fn fixture() -> (Repository, String) {
    let repo = isolated_repo().await;
    repo.migrate().await.unwrap();
    repo.bootstrap("site-storage", "site-storage-only")
        .await
        .unwrap();
    let made=repo.save("projects",None,json!({"name":"Site storage test","search_pools":[[BROWSER_SEARCH]],"reader_pools":[[BROWSER_READER]],"rewrite_count":0})).await.unwrap();
    (repo, made["project"]["id"].as_str().unwrap().into())
}

#[tokio::test]
async fn management_task_expiry_and_account_lease_cover_five_minutes() {
    let (repo, project_id) = fixture().await;
    let project = Some(uuid::Uuid::parse_str(&project_id).unwrap());
    for kind in ["analysis", "trial"] {
        let task = repo
            .site_task_create(project, kind, "site-storage", json!({"query":"weather"}))
            .await
            .unwrap();
        let created =
            chrono::DateTime::parse_from_rfc3339(task["created_at"].as_str().unwrap()).unwrap();
        let expires =
            chrono::DateTime::parse_from_rfc3339(task["expires_at"].as_str().unwrap()).unwrap();
        assert!((expires - created).num_seconds() >= 359);
    }
    let account = repo
        .site_save(
            project,
            "accounts",
            None,
            json!({"name":"Long model wait","username":"member","enabled":true}),
        )
        .await
        .unwrap();
    let aid = account["id"].as_str().unwrap();
    let initial = repo
        .site_checkout(project, "https://weather.example", aid, true, &id(), 50000)
        .await
        .unwrap();
    repo.site_release(
        project,
        &initial,
        Some(json!("profile")),
        Some(json!({"selector":"#identity","expected":"member"})),
        false,
    )
    .await
    .unwrap();
    let binding = repo
        .site_checkout(
            project,
            "https://weather.example",
            aid,
            false,
            &id(),
            305000,
        )
        .await
        .unwrap();
    let seconds:f64=sqlx::query_scalar("SELECT EXTRACT(EPOCH FROM lease_until-now())::double precision FROM site_sessions WHERE account_id=$1")
        .bind(uuid::Uuid::parse_str(aid).unwrap()).fetch_one(&repo.pool).await.unwrap();
    assert!(seconds > 300.0, "lease was truncated: {seconds}");
    repo.site_release(project, &binding, None, None, false)
        .await
        .unwrap();
    repo.close().await;
}
#[tokio::test]
async fn private_login_is_bound_to_its_creating_session_even_for_the_same_admin() {
    let (repo, project_id) = fixture().await;
    let project = Some(uuid::Uuid::parse_str(&project_id).unwrap());
    let (first, _) = repo
        .login("site-storage", "site-storage-only")
        .await
        .unwrap();
    let (second, _) = repo
        .login("site-storage", "site-storage-only")
        .await
        .unwrap();
    let make = |kind, session| {
        repo.create_bound_task(project, kind, "site-storage", json!({}), Some(session))
    };
    let login = make("login", &first).await.unwrap();
    let key = login["id"].as_str().unwrap();
    assert!(repo.session_site_task(project, key, &first).await.is_ok());
    assert!(repo.session_site_task(project, key, &second).await.is_err());
    let trial = make("trial", &first).await.unwrap();
    assert!(
        repo.session_site_task(project, trial["id"].as_str().unwrap(), &second)
            .await
            .is_ok()
    );
    repo.logout(&first).await.unwrap();
    assert!(repo.session_site_task(project, key, &first).await.is_err());
}
#[tokio::test]
async fn credentials_and_sessions_have_project_isolation_and_generation_fencing() {
    let (repo, project_id) = fixture().await;
    let project = Some(uuid::Uuid::parse_str(&project_id).unwrap());
    let account=repo.site_save(project,"accounts",None,json!({"name":"Shared credential","username":"member","enabled":true,"secret_action":"replace","secret":{"password":"never-plaintext"}})).await.unwrap();
    assert_eq!(account["has_secret"], true);
    assert!(account.get("secret").is_none());
    let aid = account["id"].as_str().unwrap();
    let stored: Vec<u8> = sqlx::query_scalar("SELECT secret FROM site_resources WHERE id=$1")
        .bind(uuid::Uuid::parse_str(aid).unwrap())
        .fetch_one(&repo.pool)
        .await
        .unwrap();
    assert!(!String::from_utf8_lossy(&stored).contains("never-plaintext"));
    let binding = repo
        .site_checkout(project, "https://weather.example", aid, true, &id(), 50000)
        .await
        .unwrap();
    assert!(repo.site_lease_valid(project, &binding).await.unwrap());
    assert_eq!(
        repo.site_checkout(project, "https://weather.example", aid, true, &id(), 50000)
            .await
            .unwrap_err()
            .code,
        "SITE_SESSION_BUSY"
    );
    repo.site_release(
        project,
        &binding,
        Some(json!("profile-secret")),
        Some(json!({"selector":"#identity","expected":"member"})),
        false,
    )
    .await
    .unwrap();
    let checked = repo
        .site_checkout(project, "https://weather.example", aid, false, &id(), 50000)
        .await
        .unwrap();
    assert_eq!(checked["profile"], "profile-secret");
    let mut keep = json!({"name":"Renamed","username":"member","enabled":true,"secret_action":"keep","expected_version":1});
    let same = repo
        .site_save(project, "accounts", Some(aid), keep.clone())
        .await
        .unwrap();
    assert_eq!(same["credential_version"], 1);
    assert!(repo.site_lease_valid(project, &checked).await.unwrap());
    keep["expected_version"] = same["version"].clone();
    keep["secret_action"] = json!("replace");
    keep["secret"] = json!({"password":"rotated"});
    let rotated = repo
        .site_save(project, "accounts", Some(aid), keep.clone())
        .await
        .unwrap();
    assert_eq!(rotated["credential_version"], 2);
    assert!(!repo.site_lease_valid(project, &checked).await.unwrap());
    // A late browser write cannot resurrect the invalidated snapshot.
    repo.site_release(
        project,
        &checked,
        Some(json!("old-snapshot")),
        Some(json!({"expected":"member"})),
        false,
    )
    .await
    .unwrap_err();
    let profile: Option<Vec<u8>> =
        sqlx::query_scalar("SELECT profile FROM site_sessions WHERE account_id=$1")
            .bind(uuid::Uuid::parse_str(aid).unwrap())
            .fetch_one(&repo.pool)
            .await
            .unwrap();
    assert!(profile.is_none());
    let other=repo.save("projects",None,json!({"name":"Other site test","search_pools":[[BROWSER_SEARCH]],"reader_pools":[[BROWSER_READER]],"rewrite_count":0})).await.unwrap();
    assert!(
        repo.site_secret(
            Some(uuid::Uuid::parse_str(other["project"]["id"].as_str().unwrap()).unwrap()),
            aid
        )
        .await
        .is_err()
    );
    keep["expected_version"] = rotated["version"].clone();
    keep["secret_action"] = json!("clear");
    keep.as_object_mut().unwrap().remove("secret");
    let cleared = repo
        .site_save(project, "accounts", Some(aid), keep)
        .await
        .unwrap();
    assert_eq!(cleared["has_secret"], false);
    assert_eq!(repo.site_secret(project, aid).await.unwrap().1, json!({}));
}
#[tokio::test]
async fn geodata_digest_publication_and_hierarchy_are_atomic() {
    let (repo, _) = fixture().await;
    let version = format!("fixture-{}", id());
    let bytes=[
        json!({"id":"country:CN","name":"China","names":["中国"],"country":"CN"}),
        json!({"id":"CN:shanghai","name":"上海","names":["Shanghai"],"country":"CN"}),
        json!({"id":"CN:hongqiao","name":"上海虹桥","names":["Shanghai Hongqiao"],"country":"CN"}),
        json!({"id":"CN:330106","name":"西湖区","names":["西湖区"],"country":"CN","province":"浙江省","city":"杭州市","district":"西湖区"}),
        json!({"id":"CN:360103","name":"西湖区","names":["西湖区"],"country":"CN","province":"江西省","city":"南昌市","district":"西湖区"}),
    ].iter().map(|r|format!("{r}\n")).collect::<String>();
    let digest = hex::encode(Sha256::digest(bytes.as_bytes()));
    assert!(
        repo.geo_import(&version, "fixture", &"0".repeat(64), bytes.as_bytes())
            .await
            .is_err()
    );
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM geo_releases WHERE version=$1)")
            .bind(&version)
            .fetch_one(&repo.pool)
            .await
            .unwrap();
    assert!(!exists);
    repo.geo_import(&version, "fixture", &digest, bytes.as_bytes())
        .await
        .unwrap();
    let result = repo.geo_resolve("中国浙江省杭州市西湖区").await.unwrap();
    assert_eq!(result["country"], "CN");
    assert_eq!(result["province"], "浙江省");
    assert_eq!(result["city"], "杭州市");
    assert_eq!(result["district"], "西湖区");
    let aliases = repo
        .geo_aliases(
            &json!({"city":"上海","country":"中国","customer_name":"上海","symbol":"CN"}),
            "CN",
        )
        .await
        .unwrap();
    assert!(
        aliases["aliases"]["city"]
            .as_array()
            .unwrap()
            .contains(&json!("shanghai"))
    );
    assert!(
        !aliases["aliases"]["city"]
            .as_array()
            .unwrap()
            .contains(&json!("shanghai hongqiao"))
    );
    assert!(
        aliases["aliases"]["country"]
            .as_array()
            .unwrap()
            .contains(&json!("china"))
    );
    assert!(aliases["aliases"].get("customer_name").is_none());
    assert!(aliases["aliases"].get("symbol").is_none());
    let ambiguous = repo.geo_resolve("西湖区").await.unwrap();
    assert_eq!(ambiguous["country"], "CN");
    assert_eq!(ambiguous["province"], Value::Null);
    assert_eq!(ambiguous["candidates"].as_array().unwrap().len(), 2);
    let oversized = "a".repeat(2 * 1024 * 1024 + 2);
    assert!(
        repo.geo_import(
            &format!("oversized-{}", id()),
            "fixture",
            &digest,
            oversized.as_bytes()
        )
        .await
        .is_err()
    );
}

#[tokio::test]
async fn a_disabled_page_cannot_publish_a_late_profile() {
    let (repo, project_id) = fixture().await;
    let project = Some(uuid::Uuid::parse_str(&project_id).unwrap());
    let account = repo
        .site_save(
            project,
            "accounts",
            None,
            json!({"name":"Profile fence","username":"member","enabled":true}),
        )
        .await
        .unwrap();
    let aid = account["id"].as_str().unwrap();
    let category = repo
        .site_save(project, "categories", None, json!({"name":"Profile fence"}))
        .await
        .unwrap();
    let input = json!({"name":"Protected source","url":"https://weather.example/search","category_id":category["id"],"country":"","fields":[],"enabled":true,"protected":true,"account_id":aid});
    let page = repo
        .site_save(project, "pages", None, input.clone())
        .await
        .unwrap();
    let initial = repo
        .site_checkout(project, "https://weather.example", aid, true, &id(), 50000)
        .await
        .unwrap();
    repo.site_release(
        project,
        &initial,
        Some(json!("stable-snapshot")),
        Some(json!({"selector":"#identity","expected":"member"})),
        false,
    )
    .await
    .unwrap();
    let mut pending = repo
        .site_checkout(project, "https://weather.example", aid, false, &id(), 50000)
        .await
        .unwrap();
    pending["page_id"] = page["id"].clone();
    pending["page_version"] = page["version"].clone();
    pending["account_id"] = account["id"].clone();
    let mut disabled = input;
    disabled["enabled"] = json!(false);
    disabled["expected_version"] = page["version"].clone();
    repo.site_save(project, "pages", page["id"].as_str(), disabled)
        .await
        .unwrap();
    assert_eq!(
        repo.site_release(project, &pending, Some(json!("late-snapshot")), None, false)
            .await
            .unwrap_err()
            .code,
        "SITE_ACCESS_REVOKED"
    );
    let current = repo
        .site_checkout(project, "https://weather.example", aid, false, &id(), 50000)
        .await
        .unwrap();
    assert_eq!(current["profile"], "stable-snapshot");
    repo.site_release(project, &current, None, None, false)
        .await
        .unwrap();
}
