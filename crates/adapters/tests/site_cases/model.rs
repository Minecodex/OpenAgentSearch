use super::fixture;
use chrono::{Duration, Utc};
use oas_adapters::repository::Repository;
use serde_json::{Value, json};

async fn model(repo: &Repository) -> Value {
    repo.save("endpoints",None,json!({"name":"Model","kind":"model","provider":"openai_compatible","adapter":"chat_model","base_url":"http://fixture.test/v1","max_concurrency":1,"timeout_ms":1000,"rpm":20,"options":{"model":"fixture","tokenizer":"cl100k_base","max_input_tokens":4096,"max_output_tokens":256}})).await.unwrap()
}
fn receipt(status: &str, version: i64, started: chrono::DateTime<Utc>) -> Value {
    json!({"resource_version":version,"status":status,"started_at":started,"tested_at":Utc::now(),"elapsed_ms":1,"reason":null,"trace_request_id":oas_domain::id()})
}

#[tokio::test]
async fn only_a_current_successful_model_test_initializes_the_site_model() {
    let (repo, _) = fixture().await;
    let first = model(&repo).await;
    let key = first["id"].as_str().unwrap();
    let now = Utc::now();
    repo.record_resource_test("endpoints", key, &receipt("error", 1, now))
        .await
        .unwrap();
    assert!(repo.setting("site-settings").await.unwrap()["model_endpoint_id"].is_null());
    repo.record_resource_test("endpoints", key, &receipt("success", 2, now))
        .await
        .unwrap();
    assert!(repo.setting("site-settings").await.unwrap()["model_endpoint_id"].is_null());
    // An older successful completion must not replace a newer failed receipt.
    repo.record_resource_test(
        "endpoints",
        key,
        &receipt("success", 1, now - Duration::seconds(1)),
    )
    .await
    .unwrap();
    assert!(repo.setting("site-settings").await.unwrap()["model_endpoint_id"].is_null());
    repo.record_resource_test(
        "endpoints",
        key,
        &receipt("success", 1, now + Duration::seconds(1)),
    )
    .await
    .unwrap();
    let chosen = repo.setting("site-settings").await.unwrap();
    assert_eq!(chosen["model_endpoint_id"], first["id"]);
    assert_eq!(chosen["version"], 2);
    let other = model(&repo).await;
    repo.record_resource_test(
        "endpoints",
        other["id"].as_str().unwrap(),
        &receipt("success", 1, now),
    )
    .await
    .unwrap();
    assert_eq!(repo.setting("site-settings").await.unwrap(), chosen);
    repo.update_setting(
        "site-settings",
        json!({"expected_version":2,"model_endpoint_id":other["id"]}),
    )
    .await
    .unwrap();
    repo.record_resource_test(
        "endpoints",
        key,
        &receipt("success", 1, now + Duration::seconds(2)),
    )
    .await
    .unwrap();
    assert_eq!(
        repo.setting("site-settings").await.unwrap()["model_endpoint_id"],
        other["id"]
    );
}

#[tokio::test]
async fn archived_or_unavailable_models_and_non_models_cannot_initialize_the_setting() {
    let (repo, _) = fixture().await;
    let now = Utc::now();
    let archived = model(&repo).await;
    let key = archived["id"].as_str().unwrap();
    repo.archive("endpoints", key, 1).await.unwrap();
    repo.record_resource_test("endpoints", key, &receipt("success", 1, now))
        .await
        .unwrap();
    let unavailable = model(&repo).await;
    let key = unavailable["id"].as_str().unwrap();
    sqlx::query("UPDATE resources SET body=jsonb_set(body,'{availability}','\"component_disabled\"') WHERE id=$1::uuid").bind(key).execute(&repo.pool).await.unwrap();
    repo.record_resource_test("endpoints", key, &receipt("success", 1, now))
        .await
        .unwrap();
    repo.record_resource_test(
        "endpoints",
        oas_domain::BROWSER_READER,
        &receipt("success", 1, now),
    )
    .await
    .unwrap();
    assert!(repo.setting("site-settings").await.unwrap()["model_endpoint_id"].is_null());
    assert_eq!(repo.setting("site-settings").await.unwrap()["version"], 1);
}

#[tokio::test]
async fn simultaneous_successes_choose_one_model_without_advancing_the_setting_twice() {
    let (repo, _) = fixture().await;
    let a = model(&repo).await;
    let b = model(&repo).await;
    let result = receipt("success", 1, Utc::now());
    let (a_result, b_result) = tokio::join!(
        repo.record_resource_test("endpoints", a["id"].as_str().unwrap(), &result),
        repo.record_resource_test("endpoints", b["id"].as_str().unwrap(), &result)
    );
    a_result.unwrap();
    b_result.unwrap();
    let setting = repo.setting("site-settings").await.unwrap();
    assert!([&a["id"], &b["id"]].contains(&&setting["model_endpoint_id"]));
    assert_eq!(setting["version"], 2);
}
