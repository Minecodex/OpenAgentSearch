//! The model wire protocol. Each stage may call exactly one named, typed tool.
//! Open maps use key/value entries on the wire so every schema can be closed.
use crate::{Error, Result};
use serde_json::{Value, json};

mod diagnostics;
pub mod page_call;
mod site;
#[cfg(test)]
mod tests;

fn object(fields: &[(&str, Value)]) -> Value {
    let properties = fields
        .iter()
        .map(|(k, v)| ((*k).to_owned(), v.clone()))
        .collect::<serde_json::Map<_, _>>();
    json!({"type":"object","properties":properties,"required":fields.iter().map(|(k,_)|*k).collect::<Vec<_>>(),"additionalProperties":false})
}
fn text() -> Value {
    json!({"type":"string"})
}
fn boolean() -> Value {
    json!({"type":"boolean"})
}
fn array(items: Value) -> Value {
    json!({"type":"array","items":items})
}
fn nullable(value: Value) -> Value {
    json!({"anyOf":[value,{"type":"null"}]})
}
fn choice(values: &[&str]) -> Value {
    json!({"type":"string","enum":values})
}
fn scalar() -> Value {
    json!({"anyOf":[text(),{"type":"number"}]})
}
fn entries(value: Value) -> Value {
    let mut schema = array(object(&[("key", text()), ("value", value)]));
    schema["maxItems"] = json!(64);
    schema
}
fn citation() -> Value {
    object(&[("source_id", text()), ("segment_id", text())])
}
fn passage() -> Value {
    object(&[
        ("source_id", text()),
        ("segment_id", text()),
        ("relevant", boolean()),
        ("summary", text()),
    ])
}
pub fn definition(task: &str, input: &Value) -> Result<Value> {
    let mut safe_input = input.clone();
    crate::privacy::redact(&mut safe_input, &[]);
    let input = &safe_input;
    if let Some(page) = page_call::page(task, input) {
        return Ok(page_call::definition(page));
    }
    let parameters = if task == "site_plan" {
        site::plan_parameters(input)
    } else {
        let result = match task {
            "rewrite" => object(&[("queries", array(text()))]),
            "score" => object(&[(
                "scores",
                array(object(&[
                    ("candidate_id", text()),
                    ("relevant", boolean()),
                    ("score", json!({"type":"integer","minimum":0,"maximum":100})),
                ])),
            )]),
            "segments" if input["passages"].is_array() => object(&[("passages", array(passage()))]),
            "segments" => passage(),
            "compress" => object(&[("summary", text()), ("citations", array(citation()))]),
            "synthesis" if input["mode"] == "whole_sources" => object(&[
                ("summary", text()),
                ("citations", array(citation())),
                ("passages", array(passage())),
            ]),
            "synthesis" => object(&[("summary", text()), ("citations", array(citation()))]),
            "cache_summary" => object(&[("summary", text())]),
            _ if task.starts_with("site_") => site::schema(task, input)?,
            _ => return Err(Error::invalid("task")),
        };
        object(&[("result", result)])
    };
    Ok(
        json!({"type":"function","function":{"name":format!("oas_{task}"),"description":format!("Submit the {task} stage result to the trusted application. This does not grant permission to execute an action."),"strict":true,"parameters":parameters}}),
    )
}

pub fn protocol_message(task: &str) -> String {
    let mut message = String::from(
        "调用指定 function tool，按其 Schema 将业务结果放入 result，不输出普通文本。仅提出结果或动作，权限与执行由应用核验。",
    );
    if task.starts_with("site_") && task != "site_login_step" {
        message.push_str("parameters、constraints 在函数参数中用 [{\"key\":\"字段名\",\"value\":\"字段值\"}]，空字典用 []，禁止重复 key。原有示例描述内部业务对象，工具参数以 Schema 为准。");
        if task == "site_step" {
            message.push_str("parameter_refs 的 key 是参数名，value 必须是当前 controls.ref，不是参数填写值。本轮可用名称、引用和填写值由 Schema 限定；不需要绑定时填 null。fill/select 直接使用 parameters 的原值，不再转换大小写或改写。");
            message.push_str("result.action 必须是对象，不能写动作字符串；单步的 ref/value/purpose 必须放在这个 action 对象内，不放在 result 顶层。");
        }
        if matches!(task, "site_plan" | "site_step") {
            message.push_str(&format!(
                "以下为合法工具参数示例，英文占位符须替换成本轮值，任选对应分支而非同时提交：{}",
                protocol_examples(task)
            ));
        }
    }
    message
}

fn protocol_examples(task: &str) -> Value {
    match task {
        "site_plan" => {
            json!([
                {"result":{"pages":[{"page_id":"CURRENT_PAGE","applicable":true,"reason":"The detail page matches the requested place","queries":[{"mode":"read","parameters":[],"constraints":[{"key":"CONSTRAINT_KEY","value":"CONSTRAINT_VALUE"}],"requested_outputs":["Requested information"]}]}]}},
                {"result":{"pages":[{"page_id":"CURRENT_PAGE","applicable":true,"reason":"Use the declared search field","queries":[{"mode":"query","parameters":[{"key":"PARAMETER_KEY","value":"PLANNED_VALUE"}],"constraints":[{"key":"CONSTRAINT_KEY","value":"CONSTRAINT_VALUE"}],"requested_outputs":["Requested information"]}]}]}}
            ])
        }
        "site_step" => json!([
            {"result":{"action":{"action":"fill","ref":"CURRENT_REF","value":"PLANNED_VALUE"},"parameter_refs":[{"key":"PARAMETER_KEY","value":"CURRENT_REF"}]}},
            {"result":{"action":{"action":"submit","ref":"CURRENT_REF"},"parameter_refs":null}},
            {"result":{"action":{"action":"click","ref":"CURRENT_REF","purpose":"submit"},"parameter_refs":null}},
            {"result":{"action":{"action":"click","ref":"CURRENT_REF","purpose":"choose"},"parameter_refs":null}},
            {"result":{"action":{"action":"read","ref":null},"parameter_refs":null}},
            {"result":{"action":{"action":"scroll","value":600},"parameter_refs":null}},
            {"result":{"action":{"action":"finish"},"facts":[{"field":"CONSTRAINT_KEY","value":"CONSTRAINT_VALUE","ref":"RESULT_REF"}],"content_refs":["RESULT_REF"],"empty":false,"empty_ref":null}}
        ]),
        _ => json!([]),
    }
}

pub fn format_error(reason: &str) -> Error {
    let mut error = Error::new(
        "MODEL_FORMAT_INVALID",
        502,
        "模型未返回符合本阶段契约的工具调用。",
        "The model did not return a tool call matching this stage's contract.",
    );
    error.details = Box::new(json!({"reason":reason}));
    error
}

/// Reject text-only, multiple, unrelated, truncated and schema-invalid calls.
/// Validation uses the exact definition sent in the prepared request.
#[cfg(test)]
fn decode(request: &Value, response: &Value, task: &str) -> Result<Value> {
    decode_with_input(request, response, task, &Value::Null)
}
pub fn decode_with_input(
    request: &Value,
    response: &Value,
    task: &str,
    input: &Value,
) -> Result<Value> {
    if response["choices"]
        .as_array()
        .is_none_or(|choices| choices.len() != 1)
    {
        return Err(format_error("expected_one_completion"));
    }
    let message = &response["choices"][0]["message"];
    if response["choices"][0]["finish_reason"] == "length"
        || message["refusal"].as_str().is_some_and(|s| !s.is_empty())
    {
        return Err(format_error("incomplete_or_refused"));
    }
    let calls = message["tool_calls"]
        .as_array()
        .filter(|c| c.len() == 1)
        .ok_or_else(|| format_error("expected_one_tool_call"))?;
    let call = &calls[0];
    let definition = &request["tools"][0]["function"];
    if call["type"] != "function"
        || call["function"]["name"] != definition["name"]
        || call["id"]
            .as_str()
            .is_none_or(|id| id.is_empty() || id.len() > 256)
    {
        return Err(format_error("unexpected_tool"));
    }
    let arguments = call["function"]["arguments"]
        .as_str()
        .ok_or_else(|| format_error("arguments_not_json_string"))?;
    let value: Value =
        serde_json::from_str(arguments).map_err(|_| format_error("arguments_not_json"))?;
    let validator =
        jsonschema::validator_for(&definition["parameters"]).map_err(|_| Error::internal())?;
    let bound_page = if definition["name"] == page_call::NAME {
        Some(page_call::page(task, input).ok_or_else(Error::internal)?)
    } else {
        None
    };
    if !validator.is_valid(&value) {
        let mut error = format_error("arguments_schema_mismatch");
        error.details["issues"] = diagnostics::issues(&validator, &value);
        if let Some(page) = bound_page {
            error.details["_rejected_result"] =
                page_call::candidates(page, &definition["parameters"], &value["result"]);
        } else if task == "site_plan" {
            error.details["_rejected_result"] = site::query_candidates(&value["result"]);
        }
        return Err(error);
    }
    let mut result = value["result"].clone();
    if let Some(page) = bound_page {
        return page_call::expand(page, &result);
    }
    if let Err(mut error) = site::normalize(task, &mut result) {
        if task == "site_plan" {
            error.details["_rejected_result"] = site::query_candidates(&value["result"]);
        }
        return Err(error);
    }
    Ok(result)
}

fn map(value: &mut Value) -> Result<()> {
    let rows = value
        .as_array()
        .filter(|rows| rows.len() <= 64)
        .ok_or_else(|| format_error("invalid_map_entries"))?;
    let mut result = serde_json::Map::new();
    for row in rows {
        let key = row["key"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format_error("invalid_map_key"))?;
        if result.insert(key.into(), row["value"].clone()).is_some() {
            return Err(format_error("duplicate_map_key"));
        }
    }
    *value = Value::Object(result);
    Ok(())
}
