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
    assert!(feedback["validation_error"].is_object());
    assert!(
        feedback["supported_field_refs"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| ["doc:2", "doc:3", "doc:4"].contains(&r["ref"].as_str().unwrap()))
    );
    assert_eq!(rejected["fields"].as_array().unwrap().len(), 4);
}

#[test]
fn analysis_accepts_real_composite_fields_and_rejects_missing_parent_dependencies() {
    let controls = vec![
        json!({"ref":"country","tag":"select","options_complete":true,"options":[{"value":"CN","label":"中国"}]}),
        json!({"ref":"city","tag":"button","role":"combobox","popup":"listbox"}),
    ];
    let mut fields = json!([{"key":"country","label":"国家","type":"enum","required":true,"choices":[],"ref":"country"},{"key":"city","label":"城市","type":"text","required":true,"choices":[],"ref":"city","contract":{"source":"cascade","depends_on":["country"]}}]);
    let input = json!({"url":"https://new-portal.example/query"});
    assert!(analysis_schema(
        &analyzed(fields.clone()),
        &input,
        &controls
    ));
    fields[1]["contract"]["depends_on"] = json!(["unobserved_parent"]);
    assert!(!analysis_schema(&analyzed(fields), &input, &controls));
}
