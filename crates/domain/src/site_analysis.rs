use crate::{Error, Result, site_view};
use serde_json::{Value, json};

pub fn input_control(control: &Value) -> bool {
    site_view::is_parameter_control(control)
}

/// Analysis needs controls and result structure, not the full reading payload.
/// Native options remain complete; result samples never certify page coverage.
pub fn project(observation: &Value) -> Value {
    let controls = observation["controls"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| {
            input_control(c)
                || c["tag"] != "a"
                    && c["allowed_actions"].as_array().is_some_and(|a| {
                        a.iter().any(|v| {
                            matches!(
                                v.as_str(),
                                Some("submit" | "click:choose" | "click:submit" | "click:expand")
                            )
                        })
                    })
        })
        .map(|c| {
            let keys = [
                "ref",
                "tag",
                "role",
                "type",
                "label",
                "name",
                "required",
                "disabled",
                "readonly",
                "value",
                "min",
                "max",
                "options",
                "options_complete",
                "option_count",
                "form",
                "form_label",
                "popup",
                "controls",
                "expanded",
            ];
            Value::Object(
                keys.into_iter()
                    .filter_map(|key| c.get(key).map(|value| (key.into(), value.clone())))
                    .collect(),
            )
        })
        .collect::<Vec<_>>();
    let mut results = observation["results"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    results.sort_by_key(|r| {
        !r["structure_hint"].as_bool().unwrap_or(false)
            && !r["identity_hint"].as_bool().unwrap_or(false)
    });
    let samples=results.iter().take(12).map(|r|json!({"ref":r["ref"],"text":r["text"].as_str().map(|s|crate::truncate(s,400)),"tag":r["locator"]["tag"],"collection_kind":r["collection_hint"]["kind"]})).collect::<Vec<_>>();
    json!({"url":observation["url"],"title":observation["title"],"source_status":observation["source_status"],"auth_wall":observation["auth_wall"],"human_challenge":observation["human_challenge"],"controls":controls,"results":samples,
        "analysis_projection":{"result_examples_only":true,"results_omitted":results.len().saturating_sub(samples.len()),"controls_omitted":observation["controls"].as_array().map_or(0,Vec::len).saturating_sub(controls.len()),"capabilities_require_live_trials":true}})
}

/// Only the trusted observation can assert that an option list is complete.
pub fn fields(proposed: &Value, controls: &[Value]) -> Result<Vec<Value>> {
    let fields = proposed
        .as_array()
        .ok_or_else(|| Error::invalid("fields"))?;
    fields
        .iter()
        .map(|field| {
            let control = controls
                .iter()
                .find(|c| c["ref"] == field["ref"] && site_view::is_parameter_control(c))
                .ok_or_else(|| Error::invalid("ref"))?;
            let mut out = field.clone();
            if out["choices"].is_null() {
                out["choices"] = json!([]);
            }
            out.as_object_mut()
                .ok_or_else(|| Error::invalid("fields"))?
                .remove("ref");
            let contract = out
                .get("contract")
                .filter(|v| v.is_object())
                .cloned()
                .unwrap_or(json!({}));
            let mut contract: crate::site_fields::Contract =
                serde_json::from_value(contract).map_err(|_| Error::invalid("contract"))?;
            // AI may describe semantics/dependencies, but cannot invent native values.
            contract.options.clear();
            contract.complete = false;
            if control["type"] == "date" {
                out["type"] = json!("date");
                contract.source = if contract.depends_on.is_empty() {
                    "free_text"
                } else {
                    "cascade"
                }
                .into();
                for (key, target) in [
                    ("min", &mut contract.min_date),
                    ("max", &mut contract.max_date),
                ] {
                    if let Some(s) = control[key].as_str().filter(|s| {
                        s.len() == 10 && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
                    }) {
                        *target = Some(s.into());
                    }
                }
            } else if control["type"] == "number" {
                out["type"] = json!("number");
                contract.source = if contract.depends_on.is_empty() {
                    "free_text"
                } else {
                    "cascade"
                }
                .into();
                contract.minimum = control["min"].as_str().and_then(|v| v.parse().ok());
                contract.maximum = control["max"].as_str().and_then(|v| v.parse().ok());
            }
            if control["tag"] == "select" {
                contract.options = control["options"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|o| {
                        let value = o["value"].as_str()?;
                        let label = o["label"].as_str()?;
                        (!value.trim().is_empty()
                            && !label.trim().is_empty()
                            && o["disabled"] != true)
                            .then(|| crate::site_fields::OptionValue {
                                value: value.into(),
                                label: label.into(),
                                ..Default::default()
                            })
                    })
                    .collect();
                contract.complete =
                    control["options_complete"] == true && !contract.options.is_empty();
                contract.source = if contract.complete {
                    "static"
                } else {
                    "dynamic"
                }
                .into();
                out["type"] = json!(if contract.complete { "enum" } else { "text" });
                out["choices"] = json!(if contract.complete {
                    contract.options.iter().map(|o| o.value.clone()).collect()
                } else {
                    Vec::<String>::new()
                });
            } else if matches!(control["role"].as_str(), Some("combobox" | "listbox"))
                || control["popup"] == "listbox"
            {
                contract.source = if contract.depends_on.is_empty() {
                    "dynamic"
                } else {
                    "cascade"
                }
                .into();
                out["type"] = json!("text");
                out["choices"] = json!([]);
            } else if contract.source == "static" || out["type"] == "enum" {
                // Unobserved checkbox groups/popups need script discovery and trials.
                contract.source = "dynamic".into();
                out["type"] = json!("text");
                out["choices"] = json!([]);
            }
            if out["type"] != "enum" {
                out["choices"] = json!([]);
            }
            out["contract"] = serde_json::to_value(contract).map_err(|_| Error::internal())?;
            Ok(out)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_date_bounds_are_not_mistaken_for_a_static_choice_list() {
        let proposed = json!([{"key":"date","label":"Date","type":"date","choices":null,"ref":"d","contract":{"source":"static","min_date":"2026-12-08","max_date":"2026-12-10"}}]);
        let fields = fields(
            &proposed,
            &[json!({"ref":"d","tag":"input","type":"date","min":"2026-12-08","max":"2026-12-10"})],
        )
        .unwrap();
        assert_eq!(fields[0]["type"], "date");
        assert_eq!(fields[0]["contract"]["source"], "free_text");
        assert_eq!(fields[0]["choices"], json!([]));
    }
    #[test]
    fn analysis_projection_preserves_every_native_choice_and_marks_result_sampling() {
        let options = (0..249)
            .map(|n| json!({"value":format!("code{n}"),"label":format!("Country {n}")}))
            .collect::<Vec<_>>();
        let view = json!({"controls":[{"ref":"country","tag":"select","options":options,"options_complete":true},{"ref":"nav","tag":"a","label":"Unrelated navigation","allowed_actions":[]}],"results":(0..100).map(|n|json!({"ref":n,"text":"Result body"})).collect::<Vec<_>>()});
        let projected = project(&view);
        assert_eq!(projected["controls"].as_array().unwrap().len(), 1);
        assert_eq!(
            projected["controls"][0]["options"]
                .as_array()
                .unwrap()
                .len(),
            249
        );
        assert_eq!(projected["controls"][0]["options_complete"], true);
        assert_eq!(projected["analysis_projection"]["results_omitted"], 88);
        assert_eq!(
            projected["analysis_projection"]["result_examples_only"],
            true
        );
    }
    #[test]
    fn native_options_are_grounded_and_partial_lists_are_never_closed_enums() {
        let f = json!([{"key":"region","label":"Region","type":"enum","choices":["invented"],"ref":"s"}]);
        let mut c = json!({"ref":"s","tag":"select","options_complete":true,"options":[{"value":"gd","label":"广东"}]});
        let out = fields(&f, &[c.clone()]).unwrap();
        assert_eq!(out[0]["choices"], json!(["gd"]));
        c["options_complete"] = json!(false);
        let out = fields(&f, &[c]).unwrap();
        assert_eq!(out[0]["type"], "text");
        assert_eq!(out[0]["contract"]["complete"], false);
    }
    #[test]
    fn a_real_combobox_is_supported_but_an_arbitrary_button_is_not_a_field() {
        let f = json!([{"key":"place","label":"Place","type":"text","ref":"c"}]);
        assert!(
            fields(
                &f,
                &[json!({"ref":"c","tag":"button","type":"button","role":"combobox"})]
            )
            .is_ok()
        );
        assert!(fields(&f, &[json!({"ref":"c","tag":"button","label":"Pay"})]).is_err());
    }
}
