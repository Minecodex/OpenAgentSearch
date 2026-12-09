pub use crate::site_view::compact as compact_observation;
pub use crate::site_view::is_parameter_control;
use crate::{Error, Result, canonical_url, validation::allowed_fields};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};

pub const PROFILE_LIMIT: usize = 64 * 1024 * 1024;
pub const LOGIN_TTL_SECONDS: i64 = 900;
pub const TASK_BUDGET_SECONDS: u64 = 300;
pub const TASK_TTL_SECONDS: i64 = TASK_BUDGET_SECONDS as i64 + 60;
pub const TASK_JOB_TTL_MS: u64 = TASK_BUDGET_SECONDS * 1000 + 5000;

pub fn model_timeout_ms(execution: crate::SiteExecution, task: &str, configured: u64) -> u64 {
    if matches!(execution, crate::SiteExecution::Administration { .. })
        && [
            "site_analyze",
            "site_plan",
            "site_step",
            "site_collect",
            "site_answer",
        ]
        .contains(&task)
    {
        TASK_BUDGET_SECONDS * 1000
    } else {
        configured
    }
}

pub fn method_eligible(result: &Value) -> bool {
    result["verified"] == true
        && result["partial"] != true
        && result["queries"].as_array().is_some_and(|queries| {
            !queries.is_empty()
                && queries
                    .iter()
                    .all(|q| q["verified"] == true && q["result"]["empty"] == false)
        })
}
pub fn query_completed(result: &Value) -> bool {
    result["verified"] == true
        || result["node"]["contract_valid"] == true
            && matches!(result["node"]["status"].as_str(), Some("ready" | "empty"))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Field {
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub choices: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contract: Option<crate::site_fields::Contract>,
}
pub fn text<'a>(body: &'a Value, key: &str, max: usize) -> Result<&'a str> {
    body[key]
        .as_str()
        .filter(|s| {
            !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)
        })
        .ok_or_else(|| Error::invalid(key))
}
pub fn conflict() -> Error {
    Error::new(
        "VERSION_CONFLICT",
        409,
        "配置版本已变化，请重载后重试。",
        "The configuration changed. Reload and try again.",
    )
}
pub fn authentication() -> Error {
    Error::new(
        "SITE_LOGIN_REQUIRED",
        409,
        "此站点需要登录或重新认证。",
        "This site requires sign-in or reauthentication.",
    )
}
pub fn authentication_failure(code: &str) -> bool {
    matches!(
        code,
        "SITE_LOGIN_REQUIRED"
            | "SITE_IDENTITY_UNVERIFIED"
            | "SITE_PROFILE_RESTORE_FAILED"
            | "ACCESS_DENIED"
    )
}
pub fn failed(code: &str) -> Error {
    if code == "SITE_PROFILE_RESTORE_FAILED" {
        return Error::new(
            code,
            502,
            "无法恢复站点登录快照，请重新登录。",
            "The saved site session could not be restored. Please sign in again.",
        );
    }
    Error::new(
        code,
        502,
        "站点查询未能取得可核验的结果。",
        "The site did not return verifiable query results.",
    )
}
pub fn insufficient_evidence() -> Error {
    Error::new(
        "SITE_EVIDENCE_INSUFFICIENT",
        502,
        "站点返回了结果，但没有足够的相关材料回答问题。",
        "The sites returned results, but there is not enough relevant evidence to answer the query.",
    )
}
pub fn country(value: &str) -> bool {
    value.is_empty() || COUNTRIES.split_whitespace().any(|c| c == value)
}
pub const COUNTRIES: &str = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW";

pub fn validate(kind: &str, body: &Value) -> Result<()> {
    let mut common = vec!["name", "expected_version"];
    match kind {
        "categories" => common.extend(["description"]),
        "pages" => common.extend([
            "url",
            "country",
            "fields",
            "category_id",
            "account_id",
            "protected",
            "enabled",
            "allowed_origins",
            "login_origins",
        ]),
        "accounts" => common.extend([
            "username",
            "enabled",
            "expected_identity",
            "secret_action",
            "secret",
        ]),
        _ => return Err(Error::invalid("kind")),
    }
    allowed_fields(body, &common)?;
    text(body, "name", 120)?;
    if let Some(version) = body.get("expected_version")
        && version.as_i64().is_none_or(|v| v < 1)
    {
        return Err(Error::invalid("expected_version"));
    }
    if kind == "categories"
        && body
            .get("description")
            .is_some_and(|v| v.as_str().is_none_or(|s| s.chars().count() > 2000))
    {
        return Err(Error::invalid("description"));
    }
    for key in ["enabled", "protected"] {
        if body.get(key).is_some_and(|v| !v.is_boolean()) {
            return Err(Error::invalid(key));
        }
    }
    if kind == "accounts" {
        for key in ["username", "expected_identity"] {
            if body.get(key).is_some_and(|v| {
                v.as_str()
                    .is_none_or(|s| s.chars().count() > 255 || s.chars().any(char::is_control))
            }) {
                return Err(Error::invalid(key));
            }
        }
        let action = body["secret_action"].as_str().unwrap_or("keep");
        if !["keep", "replace", "clear"].contains(&action)
            || action != "replace" && body.get("secret").is_some()
        {
            return Err(Error::invalid("secret_action"));
        }
        if action == "replace" {
            allowed_fields(&body["secret"], &["password"])?;
            text(&body["secret"], "password", 4096)?;
            text(body, "username", 255)?;
        }
    }
    if kind == "pages" {
        if let Some(value) = body.get("login_origins") {
            let origins = value
                .as_array()
                .ok_or_else(|| Error::invalid("login_origins"))?;
            if origins.len() > 16
                || origins
                    .iter()
                    .any(|origin| origin.as_str().is_none_or(|o| !login_origin(o)))
            {
                return Err(Error::invalid("login_origins"));
            }
        }
        if body["account_id"].is_string() && body["protected"] != true {
            return Err(Error::invalid("protected"));
        }
        let url = text(body, "url", 8192)?;
        if canonical_url(url).is_none()
            || body["protected"] == true
                && url::Url::parse(url).map_or(true, |u| u.scheme() != "https")
        {
            return Err(Error::invalid("url"));
        }
        if body
            .get("country")
            .is_some_and(|v| v.as_str().is_none_or(|s| !country(s)))
        {
            return Err(Error::invalid("country"));
        }
        let fields: Vec<Field> =
            serde_json::from_value(body.get("fields").cloned().unwrap_or(json!([])))
                .map_err(|_| Error::invalid("fields"))?;
        if fields.len() > 64 {
            return Err(Error::invalid("fields"));
        }
        let mut keys = HashSet::new();
        crate::site_fields::validate(&fields)?;
        for f in fields {
            if f.key.is_empty()
                || f.key.len() > 80
                || !f
                    .key
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "_-".contains(c))
                || f.label.trim().is_empty()
                || f.label.chars().count() > 120
                || !keys.insert(f.key)
                || !["text", "number", "date", "enum"].contains(&f.kind.as_str())
                || f.kind == "enum"
                    && (f.choices.is_empty()
                        || f.choices.len() > 512
                        || f.choices
                            .iter()
                            .any(|s| s.trim().is_empty() || s.len() > 512))
            {
                return Err(Error::invalid("fields"));
            }
        }
        let origins = body.get("allowed_origins").cloned().unwrap_or(json!([]));
        let origins = origins
            .as_array()
            .ok_or_else(|| Error::invalid("allowed_origins"))?;
        if origins.len() > 20
            || origins.iter().any(|o| {
                o.as_str()
                    .is_none_or(|s| !navigation_origin(s, body["protected"] == true))
            })
        {
            return Err(Error::invalid("allowed_origins"));
        }
    }
    Ok(())
}

pub fn login_origin(value: &str) -> bool {
    navigation_origin(value, true)
}
pub fn navigation_origin(value: &str, protected: bool) -> bool {
    url::Url::parse(value).is_ok_and(|u| {
        (u.scheme() == "https" || !protected && u.scheme() == "http")
            && u.username().is_empty()
            && u.password().is_none()
            && u.host_str().is_some_and(|s| !s.contains('*'))
            && u.origin().ascii_serialization() == value
    })
}

pub fn parameters(page: &Value, input: &Value) -> Result<BTreeMap<String, Value>> {
    let fields: Vec<Field> =
        serde_json::from_value(page["fields"].clone()).map_err(|_| Error::invalid("fields"))?;
    let map = input
        .as_object()
        .ok_or_else(|| Error::invalid("parameters"))?;
    if let Some(unknown) = map.keys().find(|k| !fields.iter().any(|f| &f.key == *k)) {
        return Err(Error::invalid(unknown));
    }
    let normalized = crate::site_fields::normalize(&fields, map)?;
    let mut output = BTreeMap::new();
    for f in fields {
        let Some(value) = normalized.get(&f.key) else {
            if f.required {
                return Err(Error::invalid(&f.key));
            }
            continue;
        };
        let valid = match f.kind.as_str() {
            "text" => value
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 2048),
            "date" => value
                .as_str()
                .is_some_and(|s| s.len() == 10 && NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()),
            "number" => value.as_f64().is_some_and(f64::is_finite),
            "enum" => value
                .as_str()
                .is_some_and(|s| f.choices.iter().any(|c| c == s)),
            _ => false,
        };
        if !valid {
            return Err(Error::invalid(&f.key));
        }
        output.insert(f.key, value.clone());
    }
    for field in serde_json::from_value::<Vec<Field>>(page["fields"].clone())
        .map_err(|_| Error::invalid("fields"))?
    {
        if let Some(value) = output.get(&field.key) {
            crate::site_fields::validate_value(
                &field,
                value,
                &output,
                page["request_date"].as_str(),
            )?;
        }
    }
    Ok(output)
}
pub fn constraints(value: &Value) -> bool {
    value.as_object().is_some_and(|m| {
        m.len() <= 64
            && m.iter().all(|(key, v)| {
                !key.is_empty()
                    && key.chars().count() <= 128
                    && (v
                        .as_str()
                        .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 2048)
                        || v.as_f64().is_some_and(f64::is_finite))
            })
    })
}

pub fn safe_action(action: &Value) -> Result<()> {
    allowed_fields(
        action,
        &[
            "action",
            "ref",
            "value",
            "url",
            "purpose",
            "credential_ref",
            "label",
        ],
    )?;
    let kind = action["action"].as_str().unwrap_or("");
    if ![
        "read",
        "fill",
        "select",
        "click",
        "submit",
        "scroll",
        "navigate",
        "finish",
        "credential",
    ]
    .contains(&kind)
    {
        return Err(Error::invalid("action"));
    }
    if ["fill", "select", "click", "submit", "credential"].contains(&kind) {
        text(action, "ref", 128)?;
    }
    if ["fill", "select"].contains(&kind)
        && !(action["value"].is_number()
            || action["value"]
                .as_str()
                .is_some_and(|s| s.chars().count() <= 8192))
    {
        return Err(Error::invalid("value"));
    }
    if kind == "click"
        && !["choose", "submit", "expand", "next"]
            .contains(&action["purpose"].as_str().unwrap_or(""))
    {
        return Err(Error::invalid("purpose"));
    }
    if kind == "navigate" && canonical_url(text(action, "url", 8192)?).is_none() {
        return Err(Error::invalid("url"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn long_management_models_use_the_task_budget_only_in_their_own_scope() {
        for execution in [
            crate::SiteExecution::Administration { project_id: None },
            crate::SiteExecution::Administration {
                project_id: Some(uuid::Uuid::new_v4()),
            },
        ] {
            for task in ["site_analyze", "site_plan", "site_step"] {
                assert_eq!(model_timeout_ms(execution, task, 24000), 300000);
            }
            for task in ["site_login_step", "rewrite", "synthesis", "cache_summary"] {
                assert_eq!(model_timeout_ms(execution, task, 24000), 24000);
            }
        }
        assert_eq!(
            model_timeout_ms(crate::SiteExecution::Business, "site_step", 24000),
            24000
        );
        assert_eq!(TASK_BUDGET_SECONDS, 300);
        assert_eq!(TASK_TTL_SECONDS, 360);
        assert_eq!(TASK_JOB_TTL_MS, 305000);
    }
    #[test]
    fn login_receivers_accept_only_exact_https_origins() {
        let mut page = json!({"name":"Flights","url":"https://travel.example/schedule","login_origins":["https://id.example"]});
        assert!(validate("pages", &page).is_ok());
        for origin in [
            "https://user@id.example",
            "https://id.example/?token=x",
            "https://id.example/path",
            "http://id.example",
            "https://*.example",
        ] {
            page["login_origins"] = json!([origin]);
            assert!(validate("pages", &page).is_err(), "{origin}");
        }
    }
    #[test]
    fn restore_failure_requests_a_fresh_login_in_both_languages() {
        let error = failed("SITE_PROFILE_RESTORE_FAILED");
        assert_eq!(error.code, "SITE_PROFILE_RESTORE_FAILED");
        assert_eq!(error.status, 502);
        assert!(error.zh.contains("重新登录"));
        assert!(error.en.contains("sign in again"));
    }
    #[test]
    fn parameters_are_owned_by_each_page() {
        let by_train =
            json!({"fields":[{"key":"train","label":"车次","type":"text","required":true}]});
        assert!(parameters(&by_train, &json!({"train":"G701"})).is_ok());
        assert!(parameters(&by_train, &json!({"origin":"上海"})).is_err());
        assert!(parameters(&by_train, &json!({})).is_err());
        assert!(safe_action(&json!({"action":"pay","ref":"x"})).is_err());
    }
    #[test]
    fn a_saved_method_requires_every_parameter_group_to_be_verified_and_nonempty() {
        let mut result = json!({"verified":true,"partial":false,"result":{"empty":false},"queries":[
            {"verified":true,"result":{"empty":false}},{"verified":true,"result":{"empty":true}}
        ]});
        assert!(!method_eligible(&result));
        result["queries"][1]["result"]["empty"] = json!(false);
        assert!(method_eligible(&result));
        result["queries"][1]["verified"] = json!(false);
        assert!(!method_eligible(&result));
        result["queries"][1]["verified"] = json!(true);
        result["partial"] = json!(true);
        assert!(!method_eligible(&result));
    }
}
