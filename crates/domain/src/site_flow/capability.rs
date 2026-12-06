use super::*;
use chrono::{DateTime, Duration, NaiveDate};
use std::collections::HashSet;

/// The same calendar lexer used for query identity also distinguishes a
/// single day from a year, multiple dates and open-ended ranges.
pub fn reference_date(question: &str, clock: &Value) -> Option<String> {
    // “今后天气” and “目前天气” use 天 as part of 天气. Similarly, the
    // English compound days must not be reduced to the last word.
    let normalized = question
        .to_lowercase()
        .replace("day after tomorrow", "后天")
        .replace("day before yesterday", "前天");
    static RANGE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?ix)(?:今天|今日|明天|明日|昨天|昨日)(?:起|开始|以来|为止)|(?:未来|过去|最近|连续|接下来)\s*[零一两二三四五六七八九十百\d]+\s*[天日周月年]|\b(?:past|last|next|coming)\s+(?:\d+|two|three|four|five|seven|few|several)\s+(?:days?|weeks?|months?|years?)\b|\b(?:starting|from|through|until|before|after|since)\s+(?:today|tomorrow|yesterday)\b").expect("calendar range expressions")
    });
    if RANGE.is_match(&normalized) {
        return None;
    }
    let conditions = crate::cache::dates::constraints(&normalized);
    if conditions.len() != 1 {
        return None;
    }
    let condition = conditions.first()?.as_str();
    let prefixes = match condition {
        "后天" => "今以之日往",
        "前天" => "目此当之以",
        _ => "",
    };
    if !prefixes.is_empty()
        && normalized.match_indices(condition).all(|(at, _)| {
            normalized[..at]
                .chars()
                .next_back()
                .is_some_and(|c| prefixes.contains(c))
        })
    {
        return None;
    }
    if let Some(day) = condition.strip_prefix('/') {
        return NaiveDate::parse_from_str(day, "%Y-%m-%d")
            .ok()
            .map(|d| d.to_string());
    }
    let offset = match condition {
        "今天" | "今日" | "today" => 0,
        "明天" | "明日" | "tomorrow" => 1,
        "昨天" | "昨日" | "yesterday" => -1,
        "后天" => 2,
        "前天" => -2,
        _ => return None,
    };
    let instant = clock["current_time"]
        .as_str()
        .or_else(|| clock["local_time"].as_str())?;
    DateTime::parse_from_rfc3339(instant)
        .ok()?
        .date_naive()
        .checked_add_signed(Duration::days(offset))
        .map(|d| d.to_string())
}

/// A handle for executable, page-local behavior. Descriptions and sample values
/// belong to the planner and never participate in replay identity.
fn program(recipe: &Value) -> Value {
    json!({
        "version": recipe["version"], "definition": recipe["definition"],
        "mode": recipe["mode"], "parameters": recipe["parameter_keys"],
        "steps": recipe["steps"], "facts": recipe["facts"],
        "content": recipe["content"], "empty": recipe["empty_target"],
        "checks": recipe["constraint_keys"], "dated_record": recipe["dated_record"]
    })
}

fn hash(mut program: Value) -> String {
    program.sort_all_objects();
    format!("op_{}", &crate::cache::hash(&program.to_string())[..24])
}
pub fn program_id(recipe: &Value) -> String {
    hash(program(recipe))
}
pub fn capability_id(recipe: &Value) -> String {
    let mut signature = program(recipe);
    // A submit receipt may repeat an already learned input binding. Both
    // layouts run the same action; keep their original receipts for replay.
    let mut written = std::collections::BTreeMap::new();
    for step in signature["steps"].as_array_mut().into_iter().flatten() {
        if let Some(key) = step["input"]["parameter"].as_str()
            && step["target"].is_object()
        {
            written.insert(key.to_owned(), step["target"].clone());
        }
        if (step["action"] == "submit" || step["purpose"] == "submit")
            && let Some(bindings) = step
                .get_mut("parameter_targets")
                .and_then(Value::as_object_mut)
        {
            bindings.retain(|key, target| written.get(key) != Some(target));
            if bindings.is_empty() {
                step.as_object_mut().unwrap().remove("parameter_targets");
            }
        }
    }
    if let Some(records) = super::dated_records::operation(recipe) {
        signature["facts"] = Value::Null;
        signature["content"] = records;
        signature["dated_record"] = Value::Null;
    }
    hash(signature)
}

pub(super) fn checks(recipe: &Value) -> Value {
    let mut keys = recipe["constraint_keys"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    if recipe["dated_record"].is_object() && !keys.iter().any(|k| k == "date") {
        keys.push(json!("date"));
    }
    Value::Array(keys)
}

/// Project only the contract into the planner. Selectors, sample questions,
/// cookies and captured page content never form part of this descriptor.
pub fn capabilities(page: &Value) -> Vec<Value> {
    let mut seen = HashSet::new();
    page["_flow"]["recipes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["version"] == 1 && r["definition"] == definition(page))
        .filter_map(|recipe| {
            let id = capability_id(recipe);
            seen.insert(id.clone()).then(|| {
                json!({
                    "id":id, "mode":recipe["mode"], "inputs":recipe["parameter_keys"],
                "checks":checks(recipe), "outputs":recipe["requested_outputs"]
                })
            })
        })
        .collect()
}

fn accepts_inputs(fields: &Value, values: &Value) -> bool {
    fields
        .as_array()
        .zip(values.as_object())
        .is_some_and(|(fields, values)| {
            fields.len() == values.len()
                && fields
                    .iter()
                    .all(|k| k.as_str().is_some_and(|k| values.contains_key(k)))
        })
}

pub fn covers(checks: &Value, constraints: &Value) -> bool {
    checks
        .as_array()
        .zip(constraints.as_object())
        .is_some_and(|(checks, values)| {
            values
                .keys()
                .all(|key| checks.iter().any(|field| field == key.as_str()))
        })
}

pub fn accepts(capability: &Value, mode: &Value, parameters: &Value, constraints: &Value) -> bool {
    if matches!(
        capability["validation"].as_str(),
        Some("script_author" | "platform_collection")
    ) {
        return capability["mode"] == *mode
            && constraints.is_object()
            && parameters.as_object().is_some_and(|values| {
                values.keys().all(|key| {
                    capability["inputs"]
                        .as_array()
                        .is_some_and(|keys| keys.iter().any(|v| v == key))
                }) && capability["required_inputs"]
                    .as_array()
                    .is_some_and(|required| {
                        required
                            .iter()
                            .all(|key| key.as_str().is_some_and(|key| values.contains_key(key)))
                    })
            });
    }
    capability["mode"] == *mode
        && accepts_inputs(&capability["inputs"], parameters)
        && covers(&capability["checks"], constraints)
}

pub fn applicable(recipe: &Value, page: &Value, parameters: &Value, constraints: &Value) -> bool {
    recipe["version"] == 1
        && recipe["definition"] == definition(page)
        && recipe["mode"] == page["query_mode"]
        && accepts_inputs(&recipe["parameter_keys"], parameters)
        && covers(&checks(recipe), constraints)
        && page["capability_id"]
            .as_str()
            .is_none_or(|id| capability_id(recipe) == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn repeated_submit_bindings_share_one_operation_without_losing_distinct_fields() {
        let field = json!({"tag":"input","path":"form>input"});
        let a = json!({"mode":"query","steps":[{"action":"fill","target":field,"input":{"parameter":"term"}},{"action":"submit","target":field}]});
        let mut b = a.clone();
        b["steps"][1]["parameter_targets"] = json!({"term":field});
        assert_eq!(capability_id(&a), capability_id(&b));
        assert_ne!(program_id(&a), program_id(&b));
        b["steps"][1]["parameter_targets"]["term"]["path"] = json!("other>input");
        assert_ne!(capability_id(&a), capability_id(&b));
    }

    #[test]
    fn independent_wording_selects_the_same_program_but_not_a_different_operation() {
        let mut page = json!({"url":"https://example.org/data","query_mode":"query","fields":[]});
        let first = json!({"version":1,"definition":definition(&page),"mode":"query",
            "parameter_keys":["term"],"constraint_keys":["term","date"],
            "steps":[{"action":"submit","target":{"path":"form#series"}}],
            "content":[{"path":"table#series"}],"requested_outputs":["Names and links"],
            "question_hash":"old question"});
        let mut renamed = first.clone();
        renamed["requested_outputs"] = json!(["Series details"]);
        renamed["question_hash"] = json!("different wording");
        assert_eq!(capability_id(&first), capability_id(&renamed));
        let mut prices = first.clone();
        prices["content"] = json!([{"path":"table#prices"}]);
        page["_flow"] = json!({"recipes":[first,renamed,prices]});
        let offered = capabilities(&page);
        assert_eq!(offered.len(), 2);
        page["capability_id"] = offered[0]["id"].clone();
        let params = json!({"term":"CPI"});
        assert!(applicable(&first, &page, &params, &json!({"term":"CPI"})));
        assert!(!applicable(&prices, &page, &params, &json!({"term":"CPI"})));
        assert!(!applicable(
            &first,
            &page,
            &params,
            &json!({"seat":"first class"})
        ));
        assert!(!applicable(
            &first,
            &page,
            &json!({"symbol":"CPI"}),
            &json!({})
        ));
    }

    #[test]
    fn relative_days_use_the_request_offset_and_preserve_ranges_and_multi_date_queries() {
        let clock =
            json!({"current_time":"2026-12-01T00:10:00+08:00","local_time":"2026-11-30T16:10:00Z"});
        for q in ["今天天气", "今天天气怎么样", "what is today's forecast?"] {
            assert_eq!(reference_date(q, &clock).as_deref(), Some("2026-12-01"));
        }
        assert_eq!(
            reference_date("yesterday", &clock).as_deref(),
            Some("2026-11-30")
        );
        assert_eq!(
            reference_date("明天", &clock).as_deref(),
            Some("2026-12-02")
        );
        assert_eq!(
            reference_date("天气 2026-12-12", &clock).as_deref(),
            Some("2026-12-12")
        );
        for q in [
            "今天和明天",
            "从今天起三天",
            "prices over the last three days including today",
            "before today",
            "截至今日",
            "今后天气",
            "2026-12-05 至 2026-12-09",
            "latest CPI value",
            "查看Boston, MA当前的本地天气预报，说明天气、气温、风力以及来源更新时间。",
            "查看北京未来几天的天气预报，按页面实际可见数据说明天气现象、温度和风向风力，保留各预报日期。",
        ] {
            assert_eq!(reference_date(q, &clock), None, "{q}");
        }
    }
}
