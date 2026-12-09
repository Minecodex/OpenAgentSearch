//! Evidence requirements shared by bundled and user-added query modules.
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Scope {
    pub operation: String,
    pub entities: String,
    pub time_range: String,
    pub coverage: String,
    pub limitations: Vec<String>,
    pub result_identity: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    pub id: String,
    pub query: String,
    pub expected: String,
    pub covers: Vec<String>,
    #[serde(default)]
    pub parameters: Value,
}
pub fn required_coverage(page: &Value) -> Vec<&'static str> {
    let fields = page["fields"]
        .as_array()
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();
    let mut kinds = vec!["variation", "paraphrase", "unsupported"];
    if fields.iter().any(|f| {
        f["type"] == "enum"
            || matches!(
                f["contract"]["source"].as_str(),
                Some("static" | "dynamic" | "cascade")
            )
    }) {
        kinds.push("selection");
    }
    if fields.iter().any(|f| f["type"] == "date") {
        kinds.push("date_boundary");
    }
    if fields.iter().any(|f| {
        f["contract"]["depends_on"]
            .as_array()
            .is_some_and(|a| !a.is_empty())
    }) {
        kinds.push("dependency");
    }
    if fields
        .iter()
        .any(|f| f["contract"]["minimum"].is_number() || f["contract"]["maximum"].is_number())
    {
        kinds.push("bounds");
    }
    kinds
}
pub fn validate(page: &Value, value: &Value) -> Result<Vec<Case>> {
    let cases: Vec<Case> =
        serde_json::from_value(value.clone()).map_err(|_| Error::invalid("acceptance_cases"))?;
    let mut ids = HashSet::new();
    let mut queries = HashSet::new();
    if cases.len() < 3
        || cases.len() > 32
        || cases.iter().any(|c| {
            c.id.is_empty()
                || c.id.len() > 80
                || !ids.insert(&c.id)
                || c.query.trim().is_empty()
                || c.query.chars().count() > 2048
                || !queries.insert(c.query.trim())
                || !["ready", "empty", "unsupported", "ambiguous"].contains(&c.expected.as_str())
                || c.covers.is_empty()
                || c.covers.len() > 16
                || c.covers.iter().any(|s| s.len() > 80)
                || !(c.parameters.is_null() || c.parameters.is_object())
        })
        || cases.iter().filter(|c| c.expected == "ready").count() < 2
        || required_coverage(page)
            .iter()
            .any(|kind| !cases.iter().any(|c| c.covers.iter().any(|s| s == kind)))
        || !cases
            .iter()
            .any(|c| c.expected == "unsupported" && c.covers.iter().any(|s| s == "unsupported"))
    {
        return Err(Error::invalid("acceptance_cases"));
    }
    Ok(cases)
}
pub fn valid_scope(value: &Value) -> bool {
    serde_json::from_value::<Scope>(value.clone()).is_ok_and(|s| {
        [&s.operation, &s.entities, &s.time_range, &s.coverage]
            .iter()
            .all(|v| !v.trim().is_empty() && v.chars().count() <= 2000)
            && !s.result_identity.is_empty()
            && s.result_identity.len() <= 32
            && s.limitations.len() <= 32
            && s.result_identity
                .iter()
                .chain(&s.limitations)
                .all(|v| !v.trim().is_empty() && v.chars().count() <= 512)
    })
}
pub fn outcome(result: &Value, error: &Value) -> Option<&'static str> {
    if error["code"] == "SITE_INPUT_AMBIGUOUS" {
        return Some("ambiguous");
    }
    if error["code"] == "SITE_QUERY_UNSUPPORTED" {
        return Some("unsupported");
    }
    let queries = result["queries"].as_array()?;
    if queries.is_empty()
        || !queries.iter().all(|q| {
            q["verified"] == true
                && q["node"]["contract_valid"] == true
                && q["result"]["collection"]["owner"] == "platform"
                && q["result"]["answer"]["supported"] == true
                && q["result"]["documents"]
                    .as_array()
                    .is_some_and(|d| !d.is_empty())
        })
    {
        return None;
    }
    if queries
        .iter()
        .all(|q| q["node"]["status"] == "empty" && q["result"]["answer"]["empty"] == true)
    {
        Some("empty")
    } else if queries
        .iter()
        .all(|q| q["node"]["status"] == "ready" && q["result"]["answer"]["empty"] != true)
    {
        Some("ready")
    } else {
        None
    }
}
pub fn record(
    node: &mut Value,
    page: &Value,
    input: &Value,
    result: &Value,
    error: &Value,
    task: &str,
) -> bool {
    let fingerprint = crate::site_node::validation_key(page, node);
    let Ok(cases) = validate(page, &node["acceptance_cases"]) else {
        return false;
    };
    if node["acceptance"]["fingerprint"] != fingerprint {
        node["acceptance"] = json!({"fingerprint":fingerprint,"cases":{}});
    }
    let actual = outcome(result, error);
    let source_matches = matches!(actual, Some("unsupported" | "ambiguous"))
        || result["planning_mode"] == "natural_language"
            && result["queries"]
                .as_array()
                .is_some_and(|q| q.iter().all(|q| q["node"]["sha256"] == node["sha256"]));
    let Some(case) = cases
        .iter()
        .find(|c| input["query"].as_str() == Some(c.query.as_str()))
    else {
        return source_matches && actual.is_some() && complete(node, page);
    };
    let parameters_match = case.parameters.as_object().is_none_or(|expected| {
        result["queries"].as_array().is_some_and(|queries| {
            queries.iter().any(|q| {
                expected
                    .iter()
                    .all(|(key, value)| q["parameters"].get(key) == Some(value))
            })
        })
    });
    if actual != Some(case.expected.as_str()) || !parameters_match || !source_matches {
        // A failed rerun invalidates this case's evidence, including prior repeats.
        node["acceptance"]["cases"]
            .as_object_mut()
            .unwrap()
            .remove(&case.id);
        return false;
    }
    let evidence = &mut node["acceptance"]["cases"][&case.id];
    let mut requests = evidence["request_ids"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    if !requests.contains(&json!(task)) {
        requests.push(json!(task));
    }
    if requests.len() > 2 {
        requests.remove(0);
    }
    *evidence = json!({"outcome":actual,"request_ids":requests,"parameters":result["queries"].as_array().map(|q|q.iter().map(|q|q["parameters"].clone()).collect::<Vec<_>>()),"tested_at":chrono::Utc::now()});
    complete(node, page)
}
fn variable_inputs(page: &Value) -> bool {
    page["fields"].as_array().into_iter().flatten().any(|f| {
        if f["required"] != true {
            return true;
        }
        let c = &f["contract"];
        if f["type"] == "enum" {
            return f["choices"].as_array().is_some_and(|a| a.len() > 1);
        }
        if c["source"] == "static" {
            return c["options"].as_array().is_some_and(|a| a.len() > 1);
        }
        if f["type"] == "number" && c["minimum"].is_number() && c["minimum"] == c["maximum"] {
            return false;
        }
        if f["type"] == "date"
            && (c["min_date"].is_string() && c["min_date"] == c["max_date"]
                || c["min_day_offset"].is_number() && c["min_day_offset"] == c["max_day_offset"])
        {
            return false;
        }
        true
    })
}
pub fn complete(node: &Value, page: &Value) -> bool {
    if !valid_scope(&node["scope"])
        || node["acceptance"]["fingerprint"] != crate::site_node::validation_key(page, node)
    {
        return false;
    }
    let Ok(cases) = validate(page, &node["acceptance_cases"]) else {
        return false;
    };
    let Some(repeated) = cases.iter().find(|c| c.expected == "ready") else {
        return false;
    };
    if !cases.iter().all(|c| {
        node["acceptance"]["cases"][&c.id]["outcome"] == c.expected
            && node["acceptance"]["cases"][&c.id]["request_ids"]
                .as_array()
                .is_some_and(|a| a.len() >= if c.id == repeated.id { 2 } else { 1 })
    }) {
        return false;
    }
    let positive = cases
        .iter()
        .filter(|c| c.expected == "ready")
        .filter_map(|c| node["acceptance"]["cases"][&c.id]["parameters"].as_array())
        .collect::<Vec<_>>();
    !variable_inputs(page) || positive.windows(2).any(|pair| pair[0] != pair[1])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_script_cannot_enable_itself_with_a_single_positive_question_or_a_timeout() {
        let p = json!({"fields":[]});
        assert!(
            validate(
                &p,
                &json!([{ "id":"a","query":"one","expected":"ready","covers":["variation"]}])
            )
            .is_err()
        );
        assert_eq!(outcome(&Value::Null, &json!({"code":"TIMEOUT"})), None);
        assert_eq!(
            outcome(&Value::Null, &json!({"code":"SITE_QUERY_UNSUPPORTED"})),
            Some("unsupported")
        );
    }
    #[test]
    fn activation_requires_frozen_source_all_cases_distinct_inputs_and_a_fresh_repeat() {
        let page = json!({"url":"https://new.example/search","fields":[{"key":"city","type":"text","required":true}]});
        let mut node = json!({"sha256":"current","scope":{"operation":"search","entities":"places","time_range":"current","coverage":"current result","limitations":[],"result_identity":["place"]},"acceptance_cases":[
            {"id":"a","query":"first target","expected":"ready","covers":["variation"]},
            {"id":"b","query":"another phrasing and target","expected":"ready","covers":["paraphrase"]},
            {"id":"n","query":"unsupported history","expected":"unsupported","covers":["unsupported"]}
        ]});
        let result = |city: &str, sha: &str| json!({"planning_mode":"natural_language","queries":[{"parameters":{"city":city},"verified":true,"node":{"status":"ready","contract_valid":true,"sha256":sha},"result":{"collection":{"owner":"platform"},"answer":{"supported":true,"empty":false},"documents":[{"text":"current evidence"}]}}]});
        assert!(!record(
            &mut node,
            &page,
            &json!({"query":"first target"}),
            &result("A", "current"),
            &Value::Null,
            "1"
        ));
        assert!(!record(
            &mut node,
            &page,
            &json!({"query":"another phrasing and target"}),
            &result("B", "old"),
            &Value::Null,
            "2"
        ));
        assert!(!record(
            &mut node,
            &page,
            &json!({"query":"another phrasing and target"}),
            &result("B", "current"),
            &Value::Null,
            "3"
        ));
        assert!(!record(
            &mut node,
            &page,
            &json!({"query":"unsupported history"}),
            &Value::Null,
            &json!({"code":"TIMEOUT"}),
            "4"
        ));
        assert!(!record(
            &mut node,
            &page,
            &json!({"query":"unsupported history"}),
            &Value::Null,
            &json!({"code":"SITE_QUERY_UNSUPPORTED"}),
            "5"
        ));
        assert!(record(
            &mut node,
            &page,
            &json!({"query":"first target"}),
            &result("A", "current"),
            &Value::Null,
            "6"
        ));
        assert!(!record(
            &mut node,
            &page,
            &json!({"query":"first target"}),
            &Value::Null,
            &json!({"code":"TIMEOUT"}),
            "7"
        ));
        assert!(!complete(&node, &page));
        node["scope"]["coverage"] = json!("a changed scope");
        assert!(!complete(&node, &page));
    }
}
