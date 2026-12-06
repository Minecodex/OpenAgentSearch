use super::{approve_fixture_page, fixture};
use oas_application::engine::Execution;
use oas_domain::{RequestStart, id, success};
use serde_json::{Value, json};

#[tokio::test]
async fn terminal_history_keeps_authorization_even_when_async_recording_is_lost() {
    let (repo, project_id) = fixture().await;
    let project = Some(uuid::Uuid::parse_str(&project_id).unwrap());
    let account = repo
        .site_save(
            project,
            "accounts",
            None,
            json!({"name":"Terminal history","username":"member","enabled":true}),
        )
        .await
        .unwrap();
    let category = repo
        .site_save(
            project,
            "categories",
            None,
            json!({"name":"Terminal history"}),
        )
        .await
        .unwrap();
    let page = repo.site_save(project,"pages",None,json!({"name":"Private history","url":"https://weather.example/report","category_id":category["id"],"fields":[],"country":"","protected":true,"account_id":account["id"],"enabled":true})).await.unwrap();
    let page = approve_fixture_page(&repo, project, &page).await;
    let request = id();
    let (_, start) = repo
        .prepare(
            RequestStart {
                id: request.clone(),
                project: Some(project_id.clone()),
                operation: "content".into(),
                origin: "business".into(),
                language: Some("en".into()),
                input: json!({"url":page["url"]}),
                started_at: chrono::Utc::now(),
                retention_days: 7,
                retention_version: 1,
                snapshot: Value::Null,
            },
            None,
        )
        .await
        .unwrap();
    let access = json!([{"page_id":page["id"],"page_version":page["version"],"account_id":account["id"],"credential_version":account["credential_version"]}]);
    let execution = Execution {
        response: success(&request, json!({"text":"private terminal report"})),
        calls: vec![],
        spans: vec![],
        materials: vec![],
        evidence: json!({"site_access":access}),
    };
    repo.terminal(&start, &execution, 12).await.unwrap();
    repo.recording_failed(&request, "diagnostics_queue_full")
        .await
        .unwrap();
    repo.site_history_check(&request).await.unwrap();
    repo.site_save(project,"accounts",account["id"].as_str(),json!({"name":"Terminal history","username":"member","enabled":false,"expected_version":account["version"],"secret_action":"keep"})).await.unwrap();
    assert_eq!(
        repo.site_history_check(&request).await.unwrap_err().code,
        "SITE_ACCESS_REVOKED"
    );
    let record: Value = sqlx::query_scalar("SELECT record FROM requests WHERE id=$1")
        .bind(uuid::Uuid::parse_str(&request).unwrap())
        .fetch_one(&repo.pool)
        .await
        .unwrap();
    assert_eq!(record["site_access"], access);
}
