use serde_json::{Value, json};

/// Keep actionable schema failures, including errors inside union branches.
/// Instance values are masked; the model must correct its native tool call.
pub(super) fn issues(validator: &jsonschema::Validator, value: &Value) -> Value {
    fn collect(error: &jsonschema::ValidationError<'_>, output: &mut Vec<Value>, depth: usize) {
        if output.len() >= 8 || depth >= 8 {
            return;
        }
        if let jsonschema::error::ValidationErrorKind::AnyOf { context } = error.kind() {
            for branch in context {
                for error in branch {
                    collect(error, output, depth + 1);
                }
            }
        } else {
            output.push(json!({"path":error.instance_path().to_string(),"schema_path":error.schema_path().to_string(),"message":crate::truncate(&error.masked().to_string(),400)}));
        }
    }
    let mut output = Vec::new();
    for error in validator.iter_errors(value) {
        collect(&error, &mut output, 0);
    }
    json!(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_required_result_field_is_reported_without_copying_instance_values() {
        let schema = json!({"type":"object","properties":{"result":{"anyOf":[{"type":"object","properties":{"supported":{"type":"boolean"},"answer":{"type":"string"}},"required":["supported","answer"],"additionalProperties":false},{"type":"object","properties":{"error":{"type":"string"}},"required":["error"],"additionalProperties":false}]}},"required":["result"]});
        let validator = jsonschema::validator_for(&schema).unwrap();
        let bad = json!({"result":{"answer":123,"private_value":"not-for-error-messages"}});
        assert!(!validator.is_valid(&bad));
        let errors = issues(&validator, &bad);
        assert!(errors.as_array().unwrap().iter().any(
            |e| e["path"] == "/result" && e["message"].as_str().unwrap().contains("supported")
        ));
        assert!(!errors.to_string().contains("not-for-error-messages"));
        let corrected = json!({"result":{"answer":"Evidence-based answer","supported":true}});
        assert!(validator.is_valid(&corrected));
    }
}
