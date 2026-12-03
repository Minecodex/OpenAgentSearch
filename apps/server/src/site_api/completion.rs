use super::*;
use oas_adapters::FlowPublication;
use oas_application::engine::Execution;
use std::time::Duration;

/// Publish availability and the terminal task result in one transaction. The
/// execution engine only returns a candidate; it never enables a webpage.
pub(super) async fn finish(
    app: &App,
    owner: Option<uuid::Uuid>,
    key: &str,
    execution: &mut Execution,
    language: &str,
) -> bool {
    let workflow = execution.response["data"]
        .as_object_mut()
        .and_then(|o| o.remove("_workflow"))
        .unwrap_or(Value::Null);
    if execution.response["error"].is_null() && workflow.is_object() {
        let result = execution.response["data"].clone();
        let publication = FlowPublication {
            recipes: &workflow["recipes"],
            superseded: &workflow["superseded"],
            sample: &workflow["sample"],
            access: &result["_access"],
            result: &result,
            attempts: workflow["attempts"].as_u64().unwrap_or(1),
        };
        let published = tokio::time::timeout(
            Duration::from_secs(5),
            app.repo.site_flow_publish(owner, key, publication),
        )
        .await;
        let error = match published {
            Ok(Ok(_)) => return true,
            Ok(Err(error)) => error,
            Err(_) => Error::timeout(),
        };
        let cancelled = app
            .site_jobs
            .active
            .lock()
            .await
            .get(key)
            .is_some_and(|t| t.is_cancelled());
        execution.response =
            if cancelled { Error::cancelled() } else { error }.envelope(key, language);
    }
    let response = &execution.response;
    let failed = !response["error"].is_null();
    let human = response["data"]["queries"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|q| q["error"]["code"] == "SITE_LOGIN_REQUIRES_USER")
        .map(|q| q["error"].clone());
    let error = if failed {
        response["error"].clone()
    } else if let Some(human) = human {
        human
    } else {
        Error::new(
            "SITE_FLOW_INVALID",
            409,
            "部分查询组未通过流程重放，网页保持停用。",
            "Some query groups did not pass workflow replay; the webpage remains disabled.",
        )
        .envelope(key, language)["error"]
            .clone()
    };
    let planning_only = execution
        .spans
        .iter()
        .any(|s| s["span"]["stage"] == "site_plan")
        && !execution
            .spans
            .iter()
            .any(|s| s["span"]["stage"] == "site_query")
        && matches!(
            error["code"].as_str(),
            Some(
                "SITE_QUERY_UNSUPPORTED"
                    | "MODEL_FAILED"
                    | "MODEL_CONTEXT_EXCEEDED"
                    | "MODEL_FORMAT_INVALID"
                    | "SITE_MODEL_INVALID"
                    | "UPSTREAM_UNAVAILABLE"
                    | "UPSTREAM_TIMEOUT"
                    | "UPSTREAM_CREDENTIALS_INVALID"
                    | "DEADLINE_EXCEEDED"
            )
        );
    let _ = tokio::time::timeout(
        Duration::from_secs(5),
        app.repo
            .site_flow_failure(owner, key, &error, planning_only),
    )
    .await;
    let result = if failed {
        Some(json!({"_access":execution.evidence["site_access"]}))
    } else {
        response.get("data").filter(|v| !v.is_null()).cloned()
    };
    app.repo
        .site_task_update(
            owner,
            key,
            if failed { "error" } else { "complete" },
            result,
            response.get("error").filter(|v| !v.is_null()).cloned(),
        )
        .await
        .unwrap_or(false)
}
