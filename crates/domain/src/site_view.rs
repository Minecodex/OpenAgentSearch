use serde_json::{Value, json};
use std::collections::BTreeMap;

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
}
