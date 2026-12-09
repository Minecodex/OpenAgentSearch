use super::*;
#[test]
fn native_option_membership_and_semantic_target_equality_are_separate_contracts() {
    let f = field(
        json!({"key":"country","type":"enum","choices":["r01","r02"],"contract":{"source":"static","complete":true,"options":[{"value":"r01","label":"中国"},{"value":"r02","label":"United States"}]}}),
    );
    let value = serde_json::to_value(&f).unwrap();
    assert!(canonical(&f, &json!("CN")).is_err());
    assert!(!known_conflict(
        &value,
        &json!("CN"),
        &json!("r01"),
        &json!({"country":"r01"})
    ));
    assert!(known_conflict(
        &value,
        &json!("r02"),
        &json!("r01"),
        &json!({"country":"r01"})
    ));
}
#[test]
fn relative_availability_uses_the_frozen_request_day_not_the_requested_historical_day() {
    let f = field(
        json!({"key":"date","type":"date","contract":{"min_day_offset":0,"max_day_offset":14}}),
    );
    let page = json!({"fields":[f],"request_date":"2026-12-08","reference_date":"1900-01-01"});
    assert!(crate::sites::parameters(&page, &json!({"date":"1900-01-01"})).is_err());
    assert!(crate::site_node::validate_sample(&page, &json!({"date":"1900-01-01"})).is_ok());
    assert!(crate::sites::parameters(&page, &json!({"date":"2026-12-22"})).is_ok());
    assert_eq!(
        request_date(
            &json!({"current_time":"2026-12-08T00:05:00+08:00","local_time":"2026-12-07T16:05:00Z"})
        ),
        Some("2026-12-08".into())
    );
}
#[test]
fn a_duplicate_city_label_is_resolved_by_its_native_parent_independent_of_field_order() {
    let city = field(
        json!({"contract":{"source":"static","complete":true,"depends_on":["country"],"options":[{"value":"us-s","label":"Springfield","parents":{"country":"US"}},{"value":"ca-s","label":"Springfield","parents":{"country":"CA"}}]}}),
    );
    let country = field(
        json!({"key":"country","contract":{"source":"static","complete":true,"options":[{"value":"US","label":"United States"},{"value":"CA","label":"Canada"}]}}),
    );
    let fields = vec![city.clone(), country];
    validate(&fields).unwrap();
    let values = normalize(
        &fields,
        json!({"city":"Springfield","country":"Canada"})
            .as_object()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(values["city"], "ca-s");
    assert_eq!(values["country"], "CA");
    assert!(equivalent_in_context(
        &serde_json::to_value(city).unwrap(),
        &json!("Springfield"),
        &json!("ca-s"),
        &json!(values)
    ));
}
fn field(extra: Value) -> Field {
    let mut v = json!({"key":"city","label":"City","type":"text","required":true,"choices":[]});
    v.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    serde_json::from_value(v).unwrap()
}
#[test]
fn options_keep_native_values_and_reject_ambiguous_aliases() {
    let f = field(
        json!({"contract":{"source":"static","complete":true,"options":[
        {"value":"g1","label":"广州","aliases":["广州市"]},{"value":"g2","label":"另一个广州"}]}}),
    );
    validate(std::slice::from_ref(&f)).unwrap();
    assert_eq!(canonical(&f, &json!("广州市")).unwrap(), json!("g1"));
    assert!(canonical(&f, &json!("未知城市")).is_err());
    let mut ambiguous = f.clone();
    ambiguous.contract.as_mut().unwrap().options[1]
        .aliases
        .push("广州市".into());
    assert!(canonical(&ambiguous, &json!("广州市")).is_err());
}
#[test]
fn dynamic_examples_are_open_and_parent_dependencies_are_enforced() {
    let f = field(
        json!({"contract":{"source":"cascade","depends_on":["country"],"options":[{"value":"g1","label":"广州","parents":{"country":"CN"}}]}}),
    );
    assert_eq!(canonical(&f, &json!("新城市")).unwrap(), json!("新城市"));
    assert!(
        validate_value(
            &f,
            &json!("g1"),
            &BTreeMap::from([("country".into(), json!("US"))]),
            None
        )
        .is_err()
    );
    let country = field(json!({"key":"country"}));
    validate(&[country, f]).unwrap();
    assert!(
        validate(&[field(
            json!({"contract":{"source":"dynamic","complete":true}})
        )])
        .is_err()
    );
}
#[test]
fn cycles_and_relative_date_boundaries_fail_closed() {
    let a = field(json!({"key":"a","contract":{"depends_on":["b"]}}));
    let b = field(json!({"key":"b","contract":{"depends_on":["a"]}}));
    assert!(validate(&[a, b]).is_err());
    let f = field(json!({"type":"date","contract":{"min_day_offset":0,"max_day_offset":14}}));
    assert!(
        validate_value(
            &f,
            &json!("2026-12-08"),
            &BTreeMap::new(),
            Some("2026-12-08")
        )
        .is_ok()
    );
    assert!(
        validate_value(
            &f,
            &json!("2026-12-23"),
            &BTreeMap::new(),
            Some("2026-12-08")
        )
        .is_err()
    );
    assert!(validate_value(&f, &json!("2026-12-08"), &BTreeMap::new(), None).is_err());
}
