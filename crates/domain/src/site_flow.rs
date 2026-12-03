//! Parameterized, document-independent query recipes. Only the trusted learner
//! compiles these from actions actually accepted by the Firefox executor.
use crate::{Error, Result, sites};
use serde_json::{Value, json};

pub const ATTEMPTS: usize = 3;
pub fn failed() -> Error {
    Error::new(
        "SITE_FLOW_INVALID",
        409,
        "已保存的查询流程与当前网页不匹配。",
        "The saved query workflow does not match the current webpage.",
    )
}
pub fn needs_trial() -> Error {
    Error::new(
        "SITE_FLOW_NOT_READY",
        409,
        "请先完成试查并验证查询流程，再启用网页。",
        "Validate the query workflow in a trial before enabling this webpage.",
    )
}
pub fn human_required() -> Error {
    Error::new(
        "SITE_LOGIN_REQUIRES_USER",
        409,
        "网站要求扫码、验证码或人工确认，已停止自动查询。",
        "The website requires a QR scan, verification code or human confirmation. Automatic querying stopped.",
    )
}
pub fn terminal(error: &Error) -> bool {
    [
        "CANCELLED",
        "UNAUTHORIZED",
        "SITE_ACCESS_REVOKED",
        "SITE_LOGIN_REQUIRES_USER",
        "SITE_AUTHENTICATION_REQUIRED",
        "SITE_LOGIN_FAILED",
        "ACCESS_DENIED",
        "ENDPOINT_RISK_CONTROL",
        "INVALID_ARGUMENT",
    ]
    .contains(&error.code.as_str())
}
pub fn definition(page: &Value) -> Value {
    json!({"url":page["url"],"fields":page["fields"],"country":page["country"],"account_id":page["account_id"],"protected":page["protected"],"allowed_origins":page["allowed_origins"],"login_origins":page["login_origins"]})
}
pub fn locator(view: &Value, reference: &Value) -> Result<Value> {
    view["controls"]
        .as_array()
        .into_iter()
        .flatten()
        .chain(view["results"].as_array().into_iter().flatten())
        .find(|n| n["ref"] == *reference)
        .and_then(|n| n.get("locator"))
        .filter(|v| {
            v["path"]
                .as_str()
                .is_some_and(|p| !p.is_empty() && p.len() < 4096)
        })
        .cloned()
        .ok_or_else(failed)
}
fn same_locator(a: &Value, b: &Value) -> bool {
    a["path"] == b["path"] && a["tag"] == b["tag"]
}
fn resolve<'a>(view: &'a Value, target: &Value, results: bool) -> Result<&'a Value> {
    let nodes: Vec<_> = view[if results { "results" } else { "controls" }]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|n| same_locator(&n["locator"], target))
        .collect();
    if nodes.len() != 1 {
        return Err(failed());
    }
    Ok(nodes[0])
}
pub fn value_source(
    action: &Value,
    step: &Value,
    view: &Value,
    parameters: &Value,
) -> Result<Value> {
    // A learned write must have a reusable target before it can be dispatched.
    locator(view, &action["ref"])?;
    let reference = &action["ref"];
    let node = view["controls"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|n| n["ref"] == *reference);
    for priority in 0..3 {
        let fields: Vec<_> = parameters
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(key, value)| match priority {
                0 => step["parameter_refs"][*key] == *reference,
                1 => node.is_some_and(|n| n["name"] == key.as_str()),
                _ => **value == action["value"],
            })
            .map(|(key, _)| key.clone())
            .collect();
        if fields.len() == 1 {
            if step["parameter_refs"]
                .get(&fields[0])
                .is_some_and(|bound| bound != reference)
            {
                return Err(failed());
            }
            return Ok(json!({"parameter":fields[0]}));
        }
        if !fields.is_empty() {
            return Err(failed());
        }
    }
    // Fixed enum choices (for example a trip-mode tab) are legitimate constants;
    // a sample parameter must never accidentally become such a constant.
    if parameters
        .as_object()
        .into_iter()
        .flatten()
        .any(|(_, v)| v == &action["value"])
    {
        return Err(failed());
    }
    Ok(json!({"literal":action["value"]}))
}

#[derive(Default)]
pub struct Learner {
    steps: Vec<Value>,
}
impl Learner {
    pub fn written_parameters(&self) -> Value {
        let keys = self
            .steps
            .iter()
            .filter_map(|step| step["input"]["parameter"].as_str())
            .collect::<std::collections::BTreeSet<_>>();
        json!(keys)
    }
    pub fn record(
        &mut self,
        action: &Value,
        step: &Value,
        view: &Value,
        parameters: &Value,
    ) -> Result<()> {
        if action["action"] == "read" {
            return Ok(());
        }
        let mut saved = action.clone();
        saved.as_object_mut().ok_or_else(failed)?.remove("ref");
        if action["ref"].is_string() {
            saved["target"] = locator(view, &action["ref"])?;
        }
        if let Some(refs) = step["parameter_refs"].as_object() {
            saved["parameter_targets"] = Value::Object(
                refs.iter()
                    .map(|(key, reference)| Ok((key.clone(), locator(view, reference)?)))
                    .collect::<Result<serde_json::Map<_, _>>>()?,
            );
        }
        if ["fill", "select"].contains(&action["action"].as_str().unwrap_or("")) {
            saved["input"] = value_source(action, step, view, parameters)?;
            saved.as_object_mut().unwrap().remove("value");
        }
        if action["action"] == "navigate" {
            let links = view["controls"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|n| {
                    n["tag"] == "a"
                        && n["navigation_href"] == action["url"]
                        && (!action["ref"].is_string() || n["ref"] == action["ref"])
                })
                .collect::<Vec<_>>();
            if links.len() != 1 {
                return Err(failed());
            }
            saved["target"] = locator(view, &links[0]["ref"])?;
            saved["navigate_from_link"] = json!(true);
            saved.as_object_mut().unwrap().remove("url");
        }
        sites::safe_action(action)?;
        self.steps.push(saved);
        Ok(())
    }
    pub fn finish(
        self,
        step: &Value,
        view: &Value,
        page: &Value,
        parameters: &Value,
        constraints: &Value,
        question: &str,
    ) -> Result<Value> {
        let facts = step["facts"]
            .as_array()
            .ok_or_else(failed)?
            .iter()
            .filter(|f| {
                f["field"]
                    .as_str()
                    .is_some_and(|k| constraints.get(k).is_some())
            })
            .map(|f| {
                let field = f["field"].as_str().ok_or_else(failed)?;
                if !constraints.get(field).is_some_and(|v| v == &f["value"]) {
                    return Err(failed());
                }
                Ok(json!({"field":field,"target":locator(view,&f["ref"])?}))
            })
            .collect::<Result<Vec<_>>>()?;
        let mut references = step["content_refs"]
            .as_array()
            .cloned()
            .ok_or_else(failed)?;
        if step["empty"] == true
            && step["empty_ref"].is_string()
            && !references.contains(&step["empty_ref"])
        {
            references.push(step["empty_ref"].clone());
        }
        let content = references
            .iter()
            .map(|r| {
                let mut target = locator(view, r)?;
                target["has_numeric_result"] = json!(
                    view["results"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .find(|n| n["ref"] == *r)
                        .is_some_and(result_has_number)
                );
                Ok(target)
            })
            .collect::<Result<Vec<_>>>()?;
        if content.is_empty() || self.steps.len() > 32 {
            return Err(failed());
        }
        Ok(
            json!({"version":1,"definition":definition(page),"mode":page["query_mode"],"parameter_keys":parameters.as_object().map(|p|p.keys().cloned().collect::<Vec<_>>()).unwrap_or_default(),
            "constraint_keys":constraints.as_object().map(|p|p.keys().cloned().collect::<Vec<_>>()).unwrap_or_default(),"requested_outputs":page["requested_outputs"],"question_hash":question_hash(question),"intent_hash":intent_hash(question,parameters,constraints),"steps":self.steps,"facts":facts,"content":content,
            "empty_target":if step["empty"]==true {locator(view,&step["empty_ref"])?}else{Value::Null}}),
        )
    }
}
pub fn is_submission(step: &Value) -> bool {
    step["action"]["action"] == "submit" || step["action"]["purpose"] == "submit"
}

/// Defaults must be exercised during learning, otherwise a successful sample
/// can compile a recipe that never writes a parameter when its value changes.
/// Suggestions are only for uniquely bound, natively writable input controls.
pub fn default_writes(
    step: &Value,
    view: &Value,
    parameters: &Value,
    written: &Value,
) -> Vec<Value> {
    let mut required = Vec::new();
    for (key, value) in parameters.as_object().into_iter().flatten() {
        if written
            .as_array()
            .is_some_and(|keys| keys.iter().any(|v| v == key))
            || !(value.is_string() || value.is_number())
        {
            continue;
        }
        let mut candidates = Vec::new();
        for node in view["controls"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|n| crate::site_view::is_parameter_control(n))
        {
            let operation = if node["tag"] == "select" {
                "select"
            } else {
                "fill"
            };
            if !node["allowed_actions"]
                .as_array()
                .is_some_and(|ops| ops.iter().any(|v| v == operation))
            {
                continue;
            }
            let text = value
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| value.to_string());
            let matches = node["value"] == *value
                || node["value"] == text
                || operation == "select"
                    && node["options"].as_array().is_some_and(|options| {
                        options
                            .iter()
                            .any(|o| o["selected"] == true && o["label"] == text)
                    });
            if !matches {
                continue;
            }
            let action = json!({"action":operation,"ref":node["ref"],"value":value});
            if value_source(&action, step, view, parameters)
                .is_ok_and(|source| source["parameter"] == key.as_str())
            {
                let rank = if step["parameter_refs"][key] == node["ref"] {
                    0
                } else if node["name"] == key.as_str() {
                    1
                } else {
                    2
                };
                candidates.push((
                    rank,
                    json!({"field":key,"ref":node["ref"],"action":operation,"value":value}),
                ));
            }
        }
        candidates.sort_by_key(|(rank, _)| *rank);
        if candidates
            .first()
            .is_some_and(|(rank, _)| candidates.iter().filter(|(r, _)| r == rank).count() == 1)
        {
            required.push(candidates.remove(0).1);
        }
    }
    required
}
pub fn applicable(
    recipe: &Value,
    page: &Value,
    parameters: &Value,
    constraints: &Value,
    question: &str,
) -> bool {
    let keys = |v: &Value| {
        v.as_object()
            .map(|o| o.keys().cloned().collect::<Vec<_>>())
            .unwrap_or_default()
    };
    recipe["version"] == 1
        && recipe["definition"] == definition(page)
        && recipe["mode"] == page["query_mode"]
        && recipe["parameter_keys"] == json!(keys(parameters))
        && recipe["constraint_keys"] == json!(keys(constraints))
        && (outputs(&recipe["requested_outputs"]) == outputs(&page["requested_outputs"])
            || question_hash(question).is_some_and(|hash| recipe["question_hash"] == hash)
            || intent_hash(question, parameters, constraints)
                .is_some_and(|hash| recipe["intent_hash"] == hash))
}

fn question_hash(question: &str) -> Option<String> {
    use sha2::{Digest, Sha256};
    if question.trim().is_empty() {
        return None;
    }
    let mut hash = Sha256::new();
    hash.update(b"site-original-question-v1\0");
    hash.update(question.as_bytes());
    Some(hex::encode(hash.finalize()))
}

// A model's free-form output descriptions can drift for the same request.
// Only declared text values become slots. Numeric limits remain literal, and
// typed segments prevent user text from impersonating a generated slot.
pub fn intent_hash(question: &str, parameters: &Value, constraints: &Value) -> Option<String> {
    let text = question
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    if text.is_empty() {
        return None;
    }
    let mut bindings = std::collections::BTreeMap::<String, Vec<String>>::new();
    for (namespace, values) in [("parameter", parameters), ("constraint", constraints)] {
        for (key, value) in values.as_object().into_iter().flatten() {
            let Some(value) = value.as_str() else {
                continue;
            };
            let value = value.trim().to_lowercase();
            if value.chars().count() < 2
                || value.chars().all(|c| c.is_numeric() || c.is_whitespace())
            {
                continue;
            }
            let mut forms = vec![value.clone()];
            if let Ok(date) = chrono::NaiveDate::parse_from_str(&value, "%Y-%m-%d") {
                for format in ["%Y年%-m月%-d日", "%Y年%m月%d日", "%Y/%-m/%-d", "%Y/%m/%d"] {
                    forms.push(date.format(format).to_string());
                }
            }
            forms.sort();
            forms.dedup();
            for form in forms {
                bindings
                    .entry(form)
                    .or_default()
                    .push(format!("{namespace}:{key}"));
            }
        }
    }
    let mut remaining = text.as_str();
    let mut parts = Vec::<Value>::new();
    while !remaining.is_empty() {
        let next = bindings
            .iter()
            .filter_map(|(value, keys)| remaining.find(value).map(|at| (at, value, keys)))
            .min_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.len().cmp(&a.1.len())));
        let Some((at, value, keys)) = next else {
            parts.push(json!(remaining));
            break;
        };
        if at > 0 {
            parts.push(json!(&remaining[..at]));
        }
        parts.push(json!({"binding":keys}));
        remaining = &remaining[at + value.len()..];
    }
    Some(crate::cache::hash(
        &json!({"version":1,"parts":parts}).to_string(),
    ))
}
pub fn outputs(value: &Value) -> Vec<String> {
    let mut values = value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|s| s.trim().to_lowercase())
        .collect::<Vec<_>>();
    values.sort();
    values.dedup();
    values
}
pub fn decision(
    recipe: &Value,
    cursor: &mut usize,
    view: &Value,
    parameters: &Value,
    constraints: &Value,
) -> Result<Value> {
    if let Some(saved) = recipe["steps"].as_array().and_then(|s| s.get(*cursor)) {
        let mut action = saved.clone();
        let object = action.as_object_mut().ok_or_else(failed)?;
        if let Some(target) = object.remove("target") {
            action["ref"] = resolve(view, &target, false)?["ref"].clone();
        }
        if action.as_object_mut().unwrap().remove("navigate_from_link") == Some(json!(true)) {
            action["url"] = view["controls"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|n| n["ref"] == action["ref"])
                .and_then(|n| n.get("navigation_href"))
                .filter(|url| url.is_string())
                .cloned()
                .ok_or_else(failed)?;
        }
        if let Some(input) = action.as_object_mut().unwrap().remove("input") {
            action["value"] = if let Some(field) = input["parameter"].as_str() {
                parameters.get(field).cloned().ok_or_else(failed)?
            } else {
                input["literal"].clone()
            };
        }
        let mut refs = parameters
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(key, value)| {
                view["controls"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|n| n["name"] == key.as_str() && n["value"] == *value)
                    .map(|n| (key.clone(), n["ref"].clone()))
            })
            .collect::<serde_json::Map<_, _>>();
        if let Some(targets) = action.as_object_mut().unwrap().remove("parameter_targets") {
            for (key, target) in targets.as_object().into_iter().flatten() {
                refs.insert(key.clone(), resolve(view, target, false)?["ref"].clone());
            }
        }
        sites::safe_action(&action)?;
        *cursor += 1;
        return Ok(json!({"action":action,"parameter_refs":refs}));
    }
    if view["query_pending"] == true {
        return Ok(json!({"action":{"action":"read"}}));
    }
    let facts=recipe["facts"].as_array().ok_or_else(failed)?.iter().map(|f|{
        let key=f["field"].as_str().ok_or_else(failed)?;
        Ok(json!({"field":key,"value":constraints.get(key).ok_or_else(failed)?,"ref":resolve(view,&f["target"],true)?["ref"]}))
    }).collect::<Result<Vec<_>>>()?;
    let nodes = recipe["content"]
        .as_array()
        .ok_or_else(failed)?
        .iter()
        .map(|l| resolve(view, l, true))
        .collect::<Result<Vec<_>>>()?;
    let known_empty = recipe
        .get("empty_target")
        .filter(|t| t.is_object())
        .and_then(|target| resolve(view, target, true).ok())
        .filter(|n| n["empty_candidate"] == true);
    let empty = known_empty
        .or_else(|| nodes.iter().copied().find(|n| n["empty_candidate"] == true))
        .filter(|_| {
            nodes.iter().all(|node| {
                node["empty_candidate"] == true
                    || node["structure_hint"] == true
                    || facts.iter().any(|fact| fact["ref"] == node["ref"])
            })
        });
    if empty.is_none()
        && recipe["content"]
            .as_array()
            .unwrap()
            .iter()
            .zip(&nodes)
            .any(|(target, node)| {
                target["has_numeric_result"] == true
                    && node["empty_candidate"] != true
                    && !result_has_number(node)
            })
    {
        return Err(failed());
    }
    let refs = nodes
        .iter()
        .map(|node| node["ref"].clone())
        .collect::<Vec<_>>();
    Ok(
        json!({"action":{"action":"finish"},"facts":facts,"content_refs":refs,"empty":empty.is_some(),"empty_ref":empty.map(|n|&n["ref"]),"parameter_refs":{}}),
    )
}

fn result_has_number(node: &Value) -> bool {
    if node["collection_hint"]["kind"] == "table_rows" {
        node["collection_hint"]["has_numeric_result"] == true
    } else {
        node["text"]
            .as_str()
            .is_some_and(|text| text.chars().any(char::is_numeric))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identical_original_questions_survive_city_spelling_changes_without_losing_shape_guards() {
        let page = json!({"id":"page","version":1,"url":"https://example.org/weather","query_mode":"read","fields":[],"requested_outputs":["Weather"]});
        let view =
            json!({"results":[{"ref":"city","text":"广州","locator":{"tag":"p","path":"p#city"}}]});
        let recipe=Learner::default().finish(&json!({"facts":[{"field":"city","value":"广州市","ref":"city"}],"content_refs":["city"],"empty":false}),&view,&page,&json!({}),&json!({"city":"广州市"}),"广州天气").unwrap();
        let mut next = page.clone();
        next["requested_outputs"] = json!(["Current forecast"]);
        assert!(applicable(
            &recipe,
            &next,
            &json!({}),
            &json!({"city":"广州"}),
            "广州天气"
        ));
        assert!(!applicable(
            &recipe,
            &next,
            &json!({}),
            &json!({"city":"广州"}),
            "广州夜间天气"
        ));
        assert!(!applicable(
            &recipe,
            &next,
            &json!({}),
            &json!({"city":"广州","date":"2026-12-03"}),
            "广州天气"
        ));
    }
    #[test]
    fn collection_recipes_rebind_the_table_not_initial_rows_and_never_treat_counts_as_numeric_data()
    {
        let page = json!({"id":"page","version":1,"url":"https://example.org/data","query_mode":"read","fields":[],"requested_outputs":[]});
        let make = |doc: &str, count: u64, numeric: bool| {
            json!({"controls":[],"results":[
            {"ref":format!("{doc}:condition"),"text":"York","locator":{"tag":"p","path":"p#condition"}},
            {"ref":format!("{doc}:table"),"text":format!("{count} rows"),"collection_hint":{"kind":"table_rows","row_count":count,"has_numeric_result":numeric},"locator":{"tag":"tbody","path":"tbody#rows"}}]})
        };
        let first = make("old", 2, true);
        let constraints = json!({"city":"York"});
        let recipe=Learner::default().finish(&json!({"facts":[{"field":"city","value":"York","ref":"old:condition"}],"content_refs":["old:table"],"empty":false}),&first,&page,&json!({}),&constraints,"York data").unwrap();
        assert_eq!(recipe["content"][0]["path"], "tbody#rows");
        let step = decision(
            &recipe,
            &mut 0,
            &make("new", 344, true),
            &json!({}),
            &constraints,
        )
        .unwrap();
        assert_eq!(step["content_refs"], json!(["new:table"]));
        assert!(
            decision(
                &recipe,
                &mut 0,
                &make("new", 344, false),
                &json!({}),
                &constraints
            )
            .is_err()
        );
    }
    #[test]
    fn an_accepted_relative_scroll_is_preserved_for_result_loading_on_replay() {
        let mut learner = Learner::default();
        learner
            .record(
                &json!({"action":"scroll","value":600}),
                &json!({}),
                &json!({}),
                &json!({}),
            )
            .unwrap();
        let recipe = json!({"steps":learner.steps});
        let mut cursor = 0;
        let next = decision(
            &recipe,
            &mut cursor,
            &json!({"document_id":"fresh-document"}),
            &json!({}),
            &json!({}),
        )
        .unwrap();
        assert_eq!(next["action"], json!({"action":"scroll","value":600}));
        assert_eq!(cursor, 1);
    }
    #[test]
    fn writable_defaults_require_an_actual_parameterized_write_and_ambiguous_controls_need_a_binding()
     {
        let parameters = json!({"date":"2026-12-03"});
        let mut view = json!({"controls":[{"ref":"doc:1","name":"native_date","tag":"input","type":"text","value":"2026-12-03","allowed_actions":["fill","submit"],"locator":{"path":"input:first-child","tag":"input"}}]});
        let step =
            json!({"action":{"action":"submit","ref":"doc:1"},"parameter_refs":{"date":"doc:1"}});
        let mut learner = Learner::default();
        assert_eq!(
            default_writes(&step, &view, &parameters, &learner.written_parameters())[0]["field"],
            "date"
        );
        learner
            .record(
                &json!({"action":"fill","ref":"doc:1","value":"2026-12-03"}),
                &step,
                &view,
                &parameters,
            )
            .unwrap();
        assert!(
            default_writes(&step, &view, &parameters, &learner.written_parameters()).is_empty()
        );
        assert_eq!(learner.steps[0]["input"]["parameter"], "date");
        let mut next = view.clone();
        next["controls"][0]["ref"] = json!("new:1");
        let recipe = json!({"steps":learner.steps});
        assert_eq!(
            decision(
                &recipe,
                &mut 0,
                &next,
                &json!({"date":"2026-12-04"}),
                &json!({})
            )
            .unwrap()["action"]["value"],
            "2026-12-04"
        );
        let mut second = view["controls"][0].clone();
        second["ref"] = json!("doc:2");
        second["locator"]["path"] = json!("input:last-child");
        view["controls"].as_array_mut().unwrap().push(second);
        assert!(default_writes(&Value::Null, &view, &parameters, &json!([])).is_empty());
        assert_eq!(
            default_writes(&step, &view, &parameters, &json!([]))[0]["ref"],
            "doc:1"
        );
        view["controls"][0]["allowed_actions"] = json!(["click:choose"]);
        assert!(default_writes(&step, &view, &parameters, &json!([])).is_empty());
    }
    #[test]
    fn output_wording_drift_reuses_the_same_parameterized_question_without_losing_shape_guards() {
        let page = json!({"url":"https://example.org/search","query_mode":"query","fields":[],"requested_outputs":["Names","Links"]});
        let parameters = json!({"search":"GDP"});
        let constraints = json!({"date":"2026-12-02"});
        let question = "Search GDP for 5 names and links";
        let recipe = json!({"version":1,"definition":definition(&page),"mode":"query","parameter_keys":["search"],"constraint_keys":["date"],"requested_outputs":page["requested_outputs"],"intent_hash":intent_hash(question,&parameters,&constraints)});
        let mut next = page.clone();
        next["requested_outputs"] = json!(["Series titles", "URLs"]);
        let current = json!({"search":"CPI"});
        assert!(applicable(
            &recipe,
            &next,
            &current,
            &constraints,
            "Search CPI for 5 names and links"
        ));
        assert!(!applicable(
            &recipe,
            &next,
            &current,
            &constraints,
            "Search CPI for 10 names and links"
        ));
        assert!(!applicable(
            &recipe,
            &next,
            &current,
            &constraints,
            "Search CPI for 5 prices"
        ));
        assert!(!applicable(&recipe, &next, &current, &constraints, ""));
        assert!(!applicable(
            &recipe,
            &next,
            &current,
            &json!({"date":"2026-12-02","market":"US"}),
            question
        ));
        next["query_mode"] = json!("read");
        assert!(!applicable(
            &recipe,
            &next,
            &current,
            &constraints,
            "Search CPI for 5 names and links"
        ));
        assert_eq!(
            intent_hash("Today weather", &json!({}), &constraints),
            intent_hash("Today weather", &json!({}), &json!({"date":"2026-12-03"}))
        );
        assert_ne!(
            intent_hash("Return 5 results", &json!({"count":"5"}), &json!({})),
            intent_hash("Return 10 results", &json!({"count":"10"}), &json!({}))
        );
        assert_eq!(
            intent_hash(
                "查询2026年12月3日天气",
                &json!({"date":"2026-12-03"}),
                &json!({})
            ),
            intent_hash(
                "查询2026年12月4日天气",
                &json!({"date":"2026-12-04"}),
                &json!({})
            )
        );
    }
    #[test]
    fn navigation_rebinds_an_observed_link_instead_of_reusing_the_old_result_url() {
        let mut learner = Learner::default();
        let view = json!({"controls":[{"ref":"doc:1","tag":"a","navigation_href":"https://example.org/result?a=old","locator":{"path":"main>a","tag":"a"}}]});
        learner.record(&json!({"action":"navigate","ref":"doc:1","url":"https://example.org/result?a=old"}),&json!({}),&view,&json!({})).unwrap();
        let recipe = json!({"steps":learner.steps});
        let mut changed = view.clone();
        changed["controls"][0]["ref"] = json!("new:7");
        changed["controls"][0]["navigation_href"] = json!("https://example.org/result?a=new");
        let result = decision(&recipe, &mut 0, &changed, &json!({}), &json!({})).unwrap();
        assert_eq!(result["action"]["ref"], "new:7");
        assert_eq!(result["action"]["url"], "https://example.org/result?a=new");
        changed["controls"][0]["navigation_href"] = Value::Null;
        assert!(decision(&recipe, &mut 0, &changed, &json!({}), &json!({})).is_err());
    }
    #[test]
    fn equal_date_values_bind_by_declared_field_before_value_fallback() {
        let values = json!({"outbound":"2026-12-01","return":"2026-12-01"});
        let view = json!({"controls":[{"ref":"doc:1","name":"outbound","locator":{"path":"form>input:first-child","tag":"input"}},
            {"ref":"doc:2","name":"return","locator":{"path":"form>input:last-child","tag":"input"}}]});
        assert_eq!(
            value_source(
                &json!({"action":"fill","ref":"doc:1","value":"2026-12-01"}),
                &json!({}),
                &view,
                &values
            )
            .unwrap()["parameter"],
            "outbound"
        );
        assert_eq!(
            value_source(
                &json!({"action":"fill","ref":"doc:2","value":"2026-12-01"}),
                &json!({"parameter_refs":{"outbound":"doc:2","return":"doc:1"}}),
                &view,
                &values
            )
            .unwrap()["parameter"],
            "outbound"
        );
    }
    #[test]
    fn empty_proof_outside_content_and_structural_headers_survive_recipe_replay() {
        let page = json!({"url":"https://example.org/search","query_mode":"query","fields":[]});
        let view = json!({"controls":[],"results":[
            {"ref":"doc:1","text":"York","locator":{"path":"main>p","tag":"p"}},
            {"ref":"doc:2","text":"Price","structure_hint":true,"locator":{"path":"main>table>th","tag":"th"}},
            {"ref":"doc:3","text":"No records","empty_candidate":true,"locator":{"path":"main>table>td","tag":"td"}}]});
        let step = json!({"action":{"action":"finish"},"facts":[{"field":"city","value":"York","ref":"doc:1"}],"content_refs":["doc:1","doc:2"],"empty":true,"empty_ref":"doc:3"});
        let recipe = Learner::default()
            .finish(
                &step,
                &view,
                &page,
                &json!({}),
                &json!({"city":"York"}),
                "York report",
            )
            .unwrap();
        let result = decision(&recipe, &mut 0, &view, &json!({}), &json!({"city":"York"})).unwrap();
        assert_eq!(result["empty"], true);
        assert_eq!(result["empty_ref"], "doc:3");
        assert!(
            result["content_refs"]
                .as_array()
                .unwrap()
                .contains(&json!("doc:3"))
        );
        let mut changed = view.clone();
        changed["results"][2]["text"] = json!("Price 12");
        changed["results"][2]["empty_candidate"] = json!(false);
        assert_eq!(
            decision(
                &recipe,
                &mut 0,
                &changed,
                &json!({}),
                &json!({"city":"York"})
            )
            .unwrap()["empty"],
            false
        );
        assert_eq!(outputs(&Value::Null), outputs(&json!([])));
        assert_eq!(
            outputs(&json!(["Weather", "Temperature"])),
            outputs(&json!(["temperature", "weather"]))
        );
    }
    #[test]
    fn a_recipe_rebinds_values_and_document_references_and_rejects_changed_structure() {
        let page = json!({"url":"https://example.org","query_mode":"query","fields":[],"requested_outputs":[]});
        let view = json!({"controls":[{"ref":"old:1","name":"city","value":"Beijing","locator":{"path":"form>input","tag":"input"}}],"results":[{"ref":"old:2","locator":{"path":"main>p","tag":"p"},"text":"Beijing"}]});
        let mut learned = Learner::default();
        learned
            .record(
                &json!({"action":"fill","ref":"old:1","value":"Beijing"}),
                &json!({}),
                &view,
                &json!({"city":"Beijing"}),
            )
            .unwrap();
        let recipe=learned.finish(&json!({"facts":[{"field":"city","value":"Beijing","ref":"old:2"}],"content_refs":["old:2"],"empty":false}),&view,&page,&json!({"city":"Beijing"}),&json!({"city":"Beijing"}), "Beijing weather").unwrap();
        let mut fresh = view.clone();
        fresh["controls"][0]["ref"] = json!("new:7");
        fresh["results"][0]["ref"] = json!("new:8");
        let mut cursor = 0;
        let step = decision(
            &recipe,
            &mut cursor,
            &fresh,
            &json!({"city":"Shanghai"}),
            &json!({"city":"Shanghai"}),
        )
        .unwrap();
        assert_eq!(step["action"]["ref"], "new:7");
        assert_eq!(step["action"]["value"], "Shanghai");
        let step = decision(
            &recipe,
            &mut cursor,
            &fresh,
            &json!({"city":"Shanghai"}),
            &json!({"city":"Shanghai"}),
        )
        .unwrap();
        assert_eq!(step["facts"][0]["value"], "Shanghai");
        assert_eq!(step["facts"][0]["ref"], "new:8");
        fresh["results"][0]["locator"]["path"] = json!("aside>p");
        assert!(
            decision(
                &recipe,
                &mut cursor,
                &fresh,
                &json!({"city":"Shanghai"}),
                &json!({"city":"Shanghai"})
            )
            .is_err()
        );
    }
}
