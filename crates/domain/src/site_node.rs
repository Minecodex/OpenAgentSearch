//! Contracts for administrator-authored, parameterized webpage query modules.
mod runtime;
use crate::{Error, Result, sites};
pub use runtime::{execute, execute_context, validate_source};
use serde_json::{Value, json};

pub const SDK_VERSION: &str = "oas-browser-v2";
pub const SOURCE_LIMIT: usize = 128 * 1024;
pub const OPERATION_LIMIT: usize = 250;
pub const MATERIAL_LIMIT: usize = 80_000;
pub const PAGE_CHARACTER_LIMIT: usize = 100_000;
pub const OUTPUT_SCHEMA: &str = include_str!("site_node/output.schema.json");
pub const SKILL: &str = include_str!("../../../assets/query-nodes/author-web-query-node/SKILL.md");
pub const SDK_REFERENCE: &str =
    include_str!("../../../assets/query-nodes/author-web-query-node/references/browser-sdk.md");

pub fn failure(code: &str) -> Error {
    let (zh, en, status) = match code {
        "SITE_NODE_REQUIRED" => (
            "请先上传网页查询脚本。",
            "Upload a webpage query script first.",
            409,
        ),
        "SITE_NODE_STALE" => (
            "网页契约已变更，请更新查询脚本。",
            "The webpage contract changed. Update its query script.",
            409,
        ),
        "SITE_NODE_NOT_READY" => (
            "当前脚本尚未试用成功，请先运行真实试用。",
            "Run a successful live trial of the current script first.",
            409,
        ),
        "SITE_NODE_TEST_RUNNING" => (
            "该网页正在试用，请等待或取消后重试。",
            "A trial is running. Wait or cancel it first.",
            409,
        ),
        "SITE_NODE_SOURCE_INVALID" => (
            "JavaScript 脚本或 query 入口无效。",
            "The JavaScript module or query entrypoint is invalid.",
            422,
        ),
        "SITE_NODE_OUTPUT_INVALID" => (
            "查询脚本返回的数据不符合输出契约。",
            "The query script returned an invalid output contract.",
            502,
        ),
        "SITE_NODE_EXECUTION_FAILED" => (
            "网页查询脚本执行失败，请下载诊断后修复。",
            "The query script failed. Download its diagnostics and repair it.",
            502,
        ),
        "SITE_NODE_LIMIT" => (
            "查询脚本超出运行资源或操作限额。",
            "The query script exceeded its execution or operation limit.",
            502,
        ),
        "SITE_INPUT_AMBIGUOUS" => (
            "查询目标存在歧义，请补充必要条件。",
            "The query target is ambiguous. Provide the missing details.",
            422,
        ),
        _ => (
            "网页查询节点不可用。",
            "The webpage query node is unavailable.",
            502,
        ),
    };
    Error::new(code, status, zh, en)
}

pub fn failure_kind(error: &Error) -> &'static str {
    if matches!(
        error.code.as_str(),
        "SITE_QUERY_UNSUPPORTED" | "SITE_INPUT_AMBIGUOUS"
    ) {
        return "input";
    }
    if error.details["phase"] == "collection" {
        return "collection";
    }
    if error.details["phase"] == "resolution" {
        return "resolution";
    }
    if error.code.starts_with("MODEL_")
        || error.code.starts_with("UPSTREAM_")
        || matches!(
            error.code.as_str(),
            "REQUEST_TIMEOUT"
                | "STAGE_BUDGET_EXCEEDED"
                | "CANCELLED"
                | "SERVICE_UNAVAILABLE"
                | "CAPACITY_EXHAUSTED"
                | "SITE_BROWSER_UNAVAILABLE"
                | "SITE_SESSION_BUSY"
        )
    {
        return "infrastructure";
    }
    if error.code == "SITE_LOGIN_REQUIRES_USER"
        || error.details["node_error"]["code"] == "ACCESS_DENIED"
    {
        return "source";
    }
    "script"
}

pub fn input_schema(page: &Value) -> Value {
    let mut properties = serde_json::Map::new();
    let mut required = Vec::new();
    for field in page["fields"].as_array().into_iter().flatten() {
        let Some(key) = field["key"].as_str() else {
            continue;
        };
        let schema = crate::site_fields::schema(field);
        properties.insert(key.into(), schema);
        if field["required"] == true {
            required.push(key);
        }
    }
    json!({"type":"object","additionalProperties":false,"properties":properties,"required":required})
}

fn definition_value(page: &Value) -> Value {
    json!({"url":page["url"],"fields":page["fields"],"country":page["country"],
        "allowed_origins":page["allowed_origins"],"login_origins":page["login_origins"],
        "account_id":page["account_id"],"protected":page["protected"]})
}
fn definition_hash(mut value: Value) -> String {
    value.sort_all_objects();
    crate::cache::hash(&value.to_string())
}
pub fn definition(page: &Value) -> String {
    let mut value = definition_value(page);
    for key in ["allowed_origins", "login_origins"] {
        let mut origins = value[key].as_array().cloned().unwrap_or_default();
        origins.sort_by(|a, b| a.as_str().cmp(&b.as_str()));
        origins.dedup();
        value[key] = json!(origins);
    }
    definition_hash(value)
}
pub fn contract_matches(page: &Value, node: &Value) -> bool {
    if node["sdk_version"] != SDK_VERSION {
        return false;
    }
    if node["definition"] == definition(page) {
        return true;
    }
    // Older saved contracts distinguished omitted empty origin lists. Accept
    // only these equivalent representations; this never grants a trial proof.
    for mask in 0..4 {
        let mut value = definition_value(page);
        for (bit, key) in ["allowed_origins", "login_origins"].iter().enumerate() {
            if value[*key].is_null() || value[*key].as_array().is_some_and(|v| v.is_empty()) {
                value[*key] = if mask & (1 << bit) == 0 {
                    json!([])
                } else {
                    Value::Null
                };
            }
        }
        if node["definition"] == definition_hash(value) {
            return true;
        }
    }
    false
}

pub fn validation_key(page: &Value, node: &Value) -> String {
    crate::cache::hash(&format!(
        "{}:{}:{}:{}:{}:{}:{}",
        definition(page),
        node["sha256"],
        SDK_VERSION,
        node["description"],
        node["scope"],
        node["acceptance_cases"],
        node["requested_outputs"]
    ))
}

pub fn metadata(source: &str) -> Result<Option<Value>> {
    let Some(rest) = source.trim_start().strip_prefix("/* OAS_QUERY_METADATA") else {
        return Ok(None);
    };
    let end = rest
        .find("*/")
        .filter(|n| *n <= 65536)
        .ok_or_else(|| Error::invalid("metadata"))?;
    let value: Value =
        serde_json::from_str(rest[..end].trim()).map_err(|_| Error::invalid("metadata"))?;
    crate::validation::allowed_fields(
        &value,
        &[
            "description",
            "requested_outputs",
            "samples",
            "sample_queries",
            "scope",
            "acceptance_cases",
        ],
    )?;
    if let Some(scope) = value.get("scope").filter(|v| !v.is_null())
        && !crate::site_acceptance::valid_scope(scope)
    {
        return Err(Error::invalid("scope"));
    }
    Ok(Some(value))
}

pub fn trial_passed(page: &Value, node: &Value) -> bool {
    node["state"] == "trial_passed"
        && contract_matches(page, node)
        && node["trial"]["fingerprint"] == validation_key(page, node)
        && crate::site_acceptance::complete(node, page)
}

pub fn validate_input(page: &Value, input: &Value) -> Result<()> {
    sites::parameters(page, input)?;
    Ok(())
}
/// Examples are not executions. Relative bounds need the eventual frozen
/// request clock; no guessed "today" is introduced while saving a draft.
pub fn validate_sample(page: &Value, input: &Value) -> Result<()> {
    let mut definition = page.clone();
    for field in definition["fields"].as_array_mut().into_iter().flatten() {
        if let Some(c) = field["contract"].as_object_mut() {
            c.remove("min_day_offset");
            c.remove("max_day_offset");
        }
    }
    validate_input(&definition, input)
}

pub fn validate_output(value: &Value) -> Result<()> {
    let schema: Value = serde_json::from_str(OUTPUT_SCHEMA).map_err(|_| Error::internal())?;
    if !jsonschema::is_valid(&schema, value) {
        return Err(failure("SITE_NODE_OUTPUT_INVALID"));
    }
    Ok(())
}

pub fn capability(page: &Value) -> Option<Value> {
    let node = &page["node"];
    if node["can_enable"] != true {
        return None;
    }
    execution_capability(page, node)
}

/// A pending saved module may be planned only inside its authorized trial.
pub fn execution_capability(page: &Value, node: &Value) -> Option<Value> {
    Some(
        json!({"id":format!("js_{}",node["sha256"].as_str()?.get(..24)?),"mode":"query",
        "inputs":page["fields"].as_array()?.iter().filter_map(|f|f["key"].as_str()).collect::<Vec<_>>(),
        "required_inputs":page["fields"].as_array()?.iter().filter(|f|f["required"]==true).filter_map(|f|f["key"].as_str()).collect::<Vec<_>>(),
        "checks":[],"outputs":node["requested_outputs"],"description":node["description"],
        "scope":node["scope"],"validation":"platform_collection"}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origin_sets_and_omitted_empty_lists_have_one_execution_identity() {
        let a = json!({"url":"https://example.org","fields":[],"country":"US","protected":false,"account_id":null,"allowed_origins":["https://b.example","https://a.example"]});
        let mut b = a.clone();
        b["login_origins"] = json!([]);
        b["allowed_origins"] = json!(["https://a.example", "https://b.example"]);
        assert_eq!(definition(&a), definition(&b));
        let old = json!({"sdk_version":SDK_VERSION,"definition":definition_hash(definition_value(&a)),"state":"ready","sha256":"source"});
        assert!(contract_matches(&a, &old));
        assert!(!trial_passed(&a, &old));
        let mut changed = a.clone();
        changed["url"] = json!("https://different.example");
        assert!(!contract_matches(&changed, &old));
    }
    #[test]
    fn public_navigation_and_protected_navigation_have_separate_origin_contracts() {
        assert!(sites::navigation_origin(
            "http://results.example:8080",
            false
        ));
        assert!(!sites::navigation_origin(
            "http://results.example:8080",
            true
        ));
        assert!(sites::login_origin("https://login.example:8443"));
        for value in [
            "https://user:secret@results.example",
            "https://results.example/path",
            "https://results.example?token=value",
            "https://results.example/#state",
            "https://*.example",
        ] {
            assert!(!sites::navigation_origin(value, false));
        }
    }
}
