use serde_json::{Value, json};
use std::collections::BTreeMap;

fn essential_result(row: &Value) -> bool {
    row["identity_hint"] == true
        || row["structure_hint"] == true
        || row["empty_candidate"] == true
        || row["locator"]["tag"] == "h1"
}

fn focus_collections(view: &mut Value) {
    let Some(rows) = view["results"].as_array() else {
        return;
    };
    if !rows
        .iter()
        .any(|row| row["collection_hint"]["kind"] == "table_rows")
    {
        return;
    }
    let selected = rows
        .iter()
        .filter(|row| {
            row["collection_hint"]["kind"] == "table_rows"
                || essential_result(row)
                || row["condition_hint"] == true
                || row["locator"]["tag"] == "time"
        })
        .cloned()
        .collect::<Vec<_>>();
    view["omitted_result_count"] = json!(rows.len().saturating_sub(selected.len()));
    view["results"] = json!(selected);
    view["observation_window"] = json!("result_collections");
}

pub fn is_parameter_control(control: &Value) -> bool {
    let choice = matches!(control["role"].as_str(), Some("combobox" | "listbox"))
        || control["popup"] == "listbox";
    (matches!(
        control["tag"].as_str(),
        Some("input" | "select" | "textarea")
    ) || matches!(control["role"].as_str(), Some("combobox" | "listbox"))
        || control["popup"] == "listbox")
        && control["disabled"] != true
        && !matches!(
            control["type"].as_str(),
            Some("password" | "file" | "hidden" | "submit" | "reset" | "image")
        )
        && (control["type"] != "button" || choice)
}

/// This only projects model material. The executor retains and verifies the
/// complete observation; an explicit read/scroll restores the full model view.
pub fn focus(view: &mut Value, constraints: &Value, expanded: bool) {
    if expanded {
        view["observation_window"] = json!("full");
        return;
    }
    if let Some(controls) = view.get_mut("controls").and_then(Value::as_array_mut) {
        let before = controls.len();
        controls.retain(|control| {
            control["allowed_actions"]
                .as_array()
                .is_none_or(|actions| !actions.is_empty())
                || control["navigation_href"].is_string()
                || control["validation"]
                    .as_str()
                    .is_some_and(|text| !text.is_empty() && text != "false")
        });
        let omitted = before - controls.len();
        if omitted > 0 {
            view["omitted_control_count"] = json!(omitted);
        }
    }
    let dates = constraints
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(_, v)| v.as_str())
        .filter(|s| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok())
        .collect::<Vec<_>>();
    let Some(rows) = view["results"].as_array() else {
        return;
    };
    let matches_date = |r: &Value| {
        r["date_context"]["date"]
            .as_str()
            .is_some_and(|date| dates.contains(&date))
    };
    if dates.is_empty() || !rows.iter().any(matches_date) {
        focus_collections(view);
        return;
    }
    let mut selected = rows
        .iter()
        .enumerate()
        .filter(|(_, r)| matches_date(r))
        .map(|(index, r)| {
            let rank = if matches_date(r) {
                if r["date_context"]["scope_ref"] == r["ref"] {
                    0
                } else if r["text"].as_str().is_some_and(|s| s.lines().count() >= 3) {
                    1
                } else {
                    2
                }
            } else {
                3
            };
            (rank, index, r.clone())
        })
        .collect::<Vec<_>>();
    selected.sort_by_key(|(rank, index, _)| (*rank, *index));
    selected.truncate(32);
    let mut selected = selected.into_iter().map(|(_, _, r)| r).collect::<Vec<_>>();
    for row in rows.iter().filter(|r| essential_result(r)) {
        if !selected.iter().any(|r| r["ref"] == row["ref"]) {
            selected.push(row.clone());
        }
    }
    let outline=rows.iter().filter(|r|!selected.iter().any(|s|s["ref"]==r["ref"])&&matches!(r["locator"]["tag"].as_str(),Some("h1"|"h2"|"h3")))
        .take(16).map(|r|json!({"ref":r["ref"],"label":r["text"].as_str().unwrap_or("").chars().take(120).collect::<String>(),"outline_only":true})).collect::<Vec<_>>();
    let omitted = rows.len().saturating_sub(selected.len());
    if omitted > 0 {
        view["truncated"] = json!(true);
    }
    view["results"] = json!(selected);
    view["result_outline"] = json!(outline);
    view["omitted_result_count"] = json!(omitted);
    view["observation_window"] = json!("date_context");
}

// The executor keeps the full observation for receipts and the human view.
// Models address nodes by references, so pixel coordinates and repeated form
// labels only waste context and do not grant any additional capability.
pub fn compact(view: &mut Value) {
    // Full submission values stay in the executor's receipt. The model already
    // receives planned parameters and current controls; repeating every filter
    // in a legacy form can otherwise exhaust the entire action budget.
    if let Some(submission) = view["last_submission"].as_object_mut()
        && let Some(fields) = submission.remove("fields")
    {
        submission.insert(
            "field_count".into(),
            json!(fields.as_array().map_or(0, Vec::len)),
        );
    }
    if let Some(rows) = view["results"].as_array_mut() {
        for row in rows {
            if let Some(object) = row.as_object_mut() {
                object.remove("locator");
            }
            if let Some(text) = row["text"].as_str()
                && text.chars().count() > 640
            {
                row["text"] = json!(text.chars().take(640).collect::<String>());
                row["preview_truncated"] = json!(true);
            }
        }
    }
    let mut forms = BTreeMap::new();
    if let Some(controls) = view["controls"].as_array_mut() {
        for control in controls {
            if let (Some(id), Some(label)) =
                (control["form"].as_str(), control["form_label"].as_str())
            {
                forms.entry(id.to_owned()).or_insert(label.to_owned());
            }
            if let Some(object) = control.as_object_mut() {
                object.remove("bounds");
                object.remove("locator");
                object.remove("form_label");
                object.retain(|key, value| {
                    !value.is_null()
                        && !(value.as_bool() == Some(false)
                            && ["disabled", "readonly", "required", "checked"]
                                .contains(&key.as_str()))
                        && !(key == "validation" && value.as_str() == Some("false"))
                });
            }
        }
    }
    if !forms.is_empty() {
        view["forms"] = json!(forms);
    }
    if let Some(object) = view.as_object_mut() {
        object.remove("viewport");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn collection_preview_keeps_conditions_and_headers_without_enumerating_rows_and_can_expand() {
        let raw = json!({"results":[{"ref":"heading","text":"Rail services","locator":{"tag":"h1"}},
            {"ref":"conditions","text":"York -> Bath","condition_hint":true,"locator":{"tag":"div"}},
            {"ref":"group","text":"first row","collection_hint":{"kind":"table_rows","row_count":300},"locator":{"tag":"tbody"}},
            {"ref":"column","text":"Fare","structure_hint":true,"locator":{"tag":"th"}},
            {"ref":"row","text":"York 20","locator":{"tag":"tr"}}]});
        let mut focused = raw.clone();
        focus(&mut focused, &json!({"city":"York"}), false);
        assert_eq!(focused["results"].as_array().unwrap().len(), 4);
        assert_eq!(focused["observation_window"], "result_collections");
        for key in ["heading", "conditions", "group", "column"] {
            assert!(
                focused["results"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|r| r["ref"] == key)
            );
        }
        let mut expanded = raw.clone();
        focus(&mut expanded, &json!({}), true);
        assert_eq!(expanded["results"], raw["results"]);
    }
    #[test]
    fn dated_model_view_retains_complete_records_identity_headers_and_empty_proof_and_can_expand() {
        let raw = json!({"results":[
            {"ref":"other","text":"Other day value 99","date_context":{"date":"2026-12-03","scope_ref":"other"},"locator":{"tag":"li"}},
            {"ref":"identity","text":"Guangzhou","identity_hint":true,"locator":{"tag":"div"}},
            {"ref":"heading","text":"Report heading","locator":{"tag":"h1"}},
            {"ref":"day","text":"2nd night","date_context":{"date":"2026-12-02","scope_ref":"record"},"locator":{"tag":"h1"}},
            {"ref":"record","text":"2nd night\nCloudy\n19 C","date_context":{"date":"2026-12-02","scope_ref":"record"},"locator":{"tag":"li"}},
            {"ref":"header","text":"Value","structure_hint":true,"locator":{"tag":"th"}},
            {"ref":"empty","text":"No records","empty_candidate":true,"locator":{"tag":"p"}},
            {"ref":"realtime","text":"Realtime module","locator":{"tag":"h2"}},
            {"ref":"unqualified","text":"Current maximum: 29","locator":{"tag":"p"}}]});
        let constraints = json!({"date":"2026-12-02"});
        let mut focused = raw.clone();
        focus(&mut focused, &constraints, false);
        assert_eq!(focused["results"][0]["ref"], "record");
        for key in ["identity", "heading", "header", "empty", "day"] {
            assert!(
                focused["results"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|r| r["ref"] == key)
            );
        }
        assert!(
            !focused["results"]
                .as_array()
                .unwrap()
                .iter()
                .any(|r| r["ref"] == "unqualified" || r["ref"] == "other")
        );
        assert_eq!(focused["result_outline"][0]["ref"], "realtime");
        assert_eq!(focused["result_outline"][0]["outline_only"], true);
        let mut expanded = raw.clone();
        focus(&mut expanded, &constraints, true);
        assert_eq!(expanded["results"], raw["results"]);
        let mut unmatched = raw.clone();
        focus(&mut unmatched, &json!({"date":"2026-12-04"}), false);
        assert_eq!(unmatched, raw);
        let mut many = json!({"results":(0..40).map(|n|json!({"ref":format!("record-{n}"),"text":"Qualified record","date_context":{"date":"2026-12-02","scope_ref":format!("record-{n}")},"locator":{"tag":"tr"}})).collect::<Vec<_>>()});
        many["results"].as_array_mut().unwrap().extend([json!({"ref":"identity","identity_hint":true,"text":"Identity","locator":{"tag":"div"}}),json!({"ref":"header","structure_hint":true,"text":"Header","locator":{"tag":"th"}}),json!({"ref":"empty","empty_candidate":true,"text":"No records","locator":{"tag":"p"}})]);
        focus(&mut many, &constraints, false);
        for reference in ["identity", "header", "empty"] {
            assert!(
                many["results"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|r| r["ref"] == reference)
            );
        }
    }
    #[test]
    fn model_previews_preserve_references_without_repeating_full_form_receipts() {
        let raw = json!({"query_pending":false,"last_submission":{"document_id":"doc","epoch":2,"fields":[{"ref":"date","value":"2026-11-30"}]},
            "controls":[{"ref":"date","value":"2026-11-30"}],"results":[{"ref":"row","text":"气".repeat(2000),"full_chars":2000}]});
        let mut preview = raw.clone();
        compact(&mut preview);
        assert!(preview["last_submission"].get("fields").is_none());
        assert_eq!(preview["last_submission"]["field_count"], 1);
        assert_eq!(preview["controls"][0]["value"], "2026-11-30");
        assert_eq!(preview["results"][0]["ref"], "row");
        assert_eq!(
            preview["results"][0]["text"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            640
        );
        assert_eq!(preview["results"][0]["full_chars"], 2000);
        assert_eq!(raw["last_submission"]["fields"][0]["value"], "2026-11-30");
        assert_eq!(
            raw["results"][0]["text"].as_str().unwrap().chars().count(),
            2000
        );
    }

    #[test]
    fn focused_actions_omit_inert_navigation_but_keep_candidates_validation_and_expansion() {
        let raw = json!({"controls":[
            {"ref":"field","allowed_actions":["fill","submit"]},
            {"ref":"choice","allowed_actions":["click:choose"],"candidate_for":"field"},
            {"ref":"link","allowed_actions":[],"navigation_href":"https://example.org/result"},
            {"ref":"invalid","allowed_actions":[],"validation":"Choose a station"},
            {"ref":"inert","allowed_actions":[],"validation":"false"},
            {"ref":"book","allowed_actions":[],"label":"Book now"}],"results":[]});
        let mut view = raw.clone();
        focus(&mut view, &json!({}), false);
        assert_eq!(view["controls"].as_array().unwrap().len(), 4);
        assert_eq!(view["omitted_control_count"], 2);
        let mut expanded = raw.clone();
        focus(&mut expanded, &json!({}), true);
        assert_eq!(expanded["controls"], raw["controls"]);
        assert_eq!(raw["controls"].as_array().unwrap().len(), 6);
    }
}
