use super::*;

fn observation() -> Vec<Value> {
    vec![
        json!({"ref":"doc:2","tag":"input","type":"text","label":"出发城市"}),
        json!({"ref":"doc:3","tag":"input","type":"text","label":"到达城市"}),
        json!({"ref":"doc:4","tag":"input","type":"text","label":"出发日期"}),
        json!({"ref":"doc:6","tag":"div","label":"1"}),
        json!({"ref":"doc:7","tag":"button","label":"经济舱"}),
    ]
}

fn analyzed(fields: Value) -> Value {
    json!({"title":"航班查询","category":{"name":"飞机票查询","description":"根据出发地、目的地和日期查询航班与价格"},
        "country":"CN","auth_needed":false,"result_fields":["航班号","价格"],"fields":fields})
}

fn field(key: &str, reference: &str, kind: &str, required: bool) -> Value {
    json!({"key":key,"label":key,"type":kind,"required":required,"choices":[],"ref":reference})
}

#[test]
fn analysis_preserves_native_flight_fields_and_rejects_custom_passenger_refs() {
    let controls = observation();
    let input = json!({"url":"https://airline.example/search"});
    let fields = json!([
        field("departure_city", "doc:2", "text", true),
        field("arrival_city", "doc:3", "text", true),
        field("departure_date", "doc:4", "date", false)
    ]);
    assert!(analysis_schema(
        &analyzed(fields.clone()),
        &input,
        &controls
    ));
    for reference in ["doc:6", "doc:7", "old:2"] {
        let mut invalid = fields.clone();
        invalid
            .as_array_mut()
            .unwrap()
            .push(field("adult", reference, "number", false));
        assert!(!analysis_schema(&analyzed(invalid), &input, &controls));
    }
}

#[test]
fn analysis_correction_identifies_unsupported_and_stale_refs_without_rewriting_fields() {
    let input = json!({"page":{"controls":observation()}});
    let rejected = analyzed(json!([
        field("departure_city", "doc:2", "text", true),
        field("adult", "doc:6", "number", false),
        field("cabin", "doc:7", "enum", false),
        field("arrival_city", "old:3", "text", true)
    ]));
    let feedback = correction("site_analyze", &input, &rejected);
    assert_eq!(
        feedback["allowed_field_tags"],
        json!(["input", "select", "textarea"])
    );
    assert_eq!(feedback["invalid_field_refs"].as_array().unwrap().len(), 3);
    assert_eq!(feedback["invalid_field_refs"][0]["key"], "adult");
    assert_eq!(feedback["invalid_field_refs"][0]["observed_tag"], "div");
    assert_eq!(feedback["invalid_field_refs"][1]["observed_tag"], "button");
    assert_eq!(
        feedback["invalid_field_refs"][2]["reason"],
        "unknown_control_ref"
    );
    assert!(
        !feedback["message"]
            .as_str()
            .unwrap()
            .contains("省略必需参数")
    );
    assert!(
        feedback["message"]
            .as_str()
            .unwrap()
            .contains("若必需参数只有未支持控件则返回 error")
    );
    assert_eq!(rejected["fields"].as_array().unwrap().len(), 4);
}

#[test]
fn analysis_prompt_explains_native_control_boundary_and_required_custom_controls() {
    let prompt = oas_domain::site_prompt::messages(
        "site_analyze",
        &json!({"page":{"controls":observation()}}),
    )
    .unwrap();
    let system = prompt[0]["content"].as_str().unwrap();
    assert!(system.contains("tag 为 input、select、textarea"));
    assert!(system.contains("必需参数若只有未支持控件，返回 error"));
    assert!(system.contains("用户明确指定的人数、舱位等条件仍须"));
}
