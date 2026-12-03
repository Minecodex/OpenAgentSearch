use crate::Project;

pub const MAX_MS: u64 = 3_600_000;
pub const JOB_GRACE_MS: u64 = 5_000;

pub fn short() -> u64 {
    15_000
}

pub fn summary() -> u64 {
    45_000
}

impl Project {
    pub fn request_timeout_ms(&self, operation: &str) -> u64 {
        match operation {
            "list" => self.list_timeout_ms,
            "content" => self.content_timeout_ms,
            _ => self.summary_timeout_ms,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::validation::validate_project;
    use serde_json::json;

    #[test]
    fn older_projects_receive_the_operation_defaults_and_custom_limits_round_trip() {
        let mut project: Project = serde_json::from_value(json!({
            "name":"Budgets", "search_pools":[], "reader_pools":[]
        }))
        .unwrap();
        assert_eq!(project.request_timeout_ms("list"), 15_000);
        assert_eq!(project.request_timeout_ms("summary"), 45_000);
        assert_eq!(project.request_timeout_ms("content"), 15_000);
        project.list_timeout_ms = 120_000;
        project.summary_timeout_ms = 180_000;
        project.content_timeout_ms = 90_000;
        validate_project(&project).unwrap();
        let saved: Project =
            serde_json::from_value(serde_json::to_value(&project).unwrap()).unwrap();
        assert_eq!(saved.request_timeout_ms("list"), 120_000);
        assert_eq!(saved.request_timeout_ms("summary"), 180_000);
        assert_eq!(saved.request_timeout_ms("content"), 90_000);
    }

    #[test]
    fn each_timeout_rejects_an_invalid_value_with_its_own_field_name() {
        for field in [
            "list_timeout_ms",
            "summary_timeout_ms",
            "content_timeout_ms",
        ] {
            for value in [0, 99, MAX_MS + 1] {
                let mut body = json!({"name":"Budgets", "search_pools":[], "reader_pools":[]});
                body[field] = json!(value);
                let project: Project = serde_json::from_value(body).unwrap();
                let error = validate_project(&project).unwrap_err();
                assert_eq!(error.details["field"], field);
            }
        }
    }
}
