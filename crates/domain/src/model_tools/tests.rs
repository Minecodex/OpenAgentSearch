use super::*;

#[test]
fn platform_query_plans_allow_omitted_optional_inputs_and_keep_arbitrary_result_conditions() {
    let mut page = json!({"id":"current","name":"City forecast","url":"https://example.org","fields":[{"key":"city","label":"City","type":"text","required":true},{"key":"date","label":"Date","type":"date","required":false}]});
    let node = json!({"sha256":"0123456789abcdef0123456789abcdef","description":"Search the requested city","requested_outputs":["Forecast"]});
    page["capabilities"] = json!([crate::site_node::execution_capability(&page, &node).unwrap()]);
    let input = json!({"pages":[page],"allow_learning":false});
    let tool = definition("site_plan", &input).unwrap();
    assert_eq!(tool["function"]["name"], "oas_query_page");
    let mut args = json!({"result":{"inputs":{"city":"Tokyo","date":null},"constraints":[{"key":"period","value":"night"}],"requested_outputs":["Forecast"]}});
    let schema = &tool["function"]["parameters"];
    assert!(jsonschema::is_valid(schema, &args));
    let expanded = decode_with_input(
        &json!({"tools":[tool]}),
        &reply("query_page", args["result"].clone()),
        "site_plan",
        &input,
    )
    .unwrap();
    assert_eq!(
        expanded["pages"][0]["queries"][0]["parameters"],
        json!({"city":"Tokyo"})
    );
    assert_eq!(
        expanded["pages"][0]["queries"][0]["capability_id"],
        "js_0123456789abcdef01234567"
    );
    assert_eq!(
        expanded["pages"][0]["queries"][0]["requested_outputs"],
        json!(["Forecast"])
    );
    args["result"]["inputs"]["city"] = Value::Null;
    assert!(!jsonschema::is_valid(schema, &args));
    args["result"]["inputs"] = json!({"city":"Tokyo","date":null,"unknown":"bad"});
    assert!(!jsonschema::is_valid(schema, &args));
}

fn request(task: &str, input: Value) -> Value {
    json!({"tools":[definition(task,&input).unwrap()]})
}
#[test]
fn prompt_wire_examples_pass_the_exact_tools_and_flat_actions_still_fail() {
    let input = json!({"parameters":{"search":"GDP"},"observation":{"controls":[{"ref":"doc:1","tag":"input","type":"text","allowed_actions":["fill","submit"],"locator":{"path":"input","tag":"input"}}]}});
    for task in ["site_plan", "site_step"] {
        let req = request(task, input.clone());
        let rendered = protocol_examples(task).to_string();
        let rendered = rendered
            .replace("CURRENT_PAGE", "page-1")
            .replace("PARAMETER_KEY", "search")
            .replace("CONSTRAINT_KEY", "search")
            .replace("CONSTRAINT_VALUE", "GDP")
            .replace("PLANNED_VALUE", "GDP")
            .replace("CURRENT_REF", "doc:1")
            .replace("RESULT_REF", "doc:result");
        for example in serde_json::from_str::<Value>(&rendered)
            .unwrap()
            .as_array()
            .unwrap()
        {
            assert!(
                decode(&req, &reply(task, example["result"].clone()), task).is_ok(),
                "{task}: {example}"
            );
        }
    }
    let req = request("site_step", input);
    assert!(
        decode(
            &req,
            &reply(
                "site_step",
                json!({"action":"fill","ref":"doc:1","value":"GDP","parameter_refs":null})
            ),
            "site_step"
        )
        .is_err()
    );
}
#[test]
fn browser_bindings_use_current_input_refs_and_exact_planned_scalars() {
    let input = json!({"parameters":{"search_term":"gdp","date":"2026-12-03"},"observation":{"controls":[
        {"ref":"doc:1","tag":"input","type":"text","allowed_actions":["fill","submit"],"locator":{"path":"input:first-child","tag":"input"}},
        {"ref":"doc:2","tag":"input","type":"date","allowed_actions":["fill"],"locator":{"path":"input:nth-of-type(2)","tag":"input"}},
        {"ref":"doc:button","tag":"button","type":"submit","allowed_actions":["click:submit"]},
        {"ref":"doc:command","tag":"input","type":"submit","locator":{"path":"input[type=submit]","tag":"input"}},
        {"ref":"doc:inert","tag":"input","type":"text","allowed_actions":[],"locator":{"path":"input#inert","tag":"input"}},
        {"ref":"doc:missing","tag":"input","type":"text"}]}});
    let req = request("site_step", input);
    let valid = json!({"action":{"action":"fill","ref":"doc:1","value":"gdp"},"parameter_refs":[{"key":"search_term","value":"doc:1"}]});
    assert!(decode(&req, &reply("site_step", valid.clone()), "site_step").is_ok());
    for (field, value) in [("value", json!("GDP")), ("ref", json!("old:1"))] {
        let mut invalid = valid.clone();
        invalid["action"][field] = value;
        assert!(decode(&req, &reply("site_step", invalid), "site_step").is_err());
    }
    for reference in [
        "gdp",
        "old:1",
        "doc:button",
        "doc:command",
        "doc:missing",
        "doc:inert",
    ] {
        let mut invalid = valid.clone();
        invalid["parameter_refs"][0]["value"] = json!(reference);
        assert!(decode(&req, &reply("site_step", invalid), "site_step").is_err());
    }
    let empty = request(
        "site_step",
        json!({"parameters":{},"observation":{"controls":[]}}),
    );
    assert!(
        decode(
            &empty,
            &reply(
                "site_step",
                json!({"action":{"action":"read","ref":null},"parameter_refs":null})
            ),
            "site_step"
        )
        .is_ok()
    );
    assert!(decode(&empty, &reply("site_step", valid), "site_step").is_err());
    let same = request(
        "site_step",
        json!({"parameters":{"outbound":"2026-12-03","return":"2026-12-03"},"observation":{"controls":[{"tag":"input","ref":"doc:1","locator":{"path":"input:first-child","tag":"input"}},{"tag":"input","ref":"doc:2","locator":{"path":"input:last-child","tag":"input"}}]}}),
    );
    closed(&same["tools"][0]["function"]["parameters"]);
    assert!(decode(&same,&reply("site_step",json!({"action":{"action":"fill","ref":"doc:1","value":"2026-12-03"},"parameter_refs":[{"key":"outbound","value":"doc:1"},{"key":"return","value":"doc:2"}]})),"site_step").is_ok());
    let private = request(
        "site_step",
        json!({"parameters":{"password":"credential-canary","api_key":"key-canary","query":"public"},"observation":{"controls":[{"tag":"input","ref":"doc:1","locator":{"path":"input","tag":"input"}}]}}),
    );
    assert!(!private.to_string().contains("credential-canary"));
    assert!(!private.to_string().contains("key-canary"));
}
fn reply(task: &str, result: Value) -> Value {
    json!({"choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","content":null,"tool_calls":[{"id":"call_fixture","type":"function","function":{"name":format!("oas_{task}"),"arguments":json!({"result":result}).to_string()}}]}}]})
}

#[test]
fn both_plan_envelopes_validate_each_page_and_its_typed_bindings_before_normalization() {
    let req = request(
        "site_plan",
        json!({"allow_learning":false,"pages":[{"capabilities":[
        {"id":"forecast","mode":"read","inputs":[],"checks":["date"]}]}]}),
    );
    let pages = json!([{"page_id":"p","applicable":true,"reason":"forecast","queries":[{
        "capability_id":"forecast","mode":"read","parameters":[],"constraints":[{"key":"date","value":"2026-12-03"}],
        "requested_outputs":["temperature"]}]}]);
    let flat = decode(&req, &reply("site_plan", pages.clone()), "site_plan").unwrap();
    let wrapped = decode(
        &req,
        &reply("site_plan", json!({"pages":pages})),
        "site_plan",
    )
    .unwrap();
    assert_eq!(flat, wrapped);
    let mut wrong = pages;
    wrong[0]["queries"][0]["capability_id"] = json!("unpublished");
    for malformed in [wrong.clone(), json!({"pages":wrong})] {
        assert!(decode(&req, &reply("site_plan", malformed), "site_plan").is_err());
    }
}
fn closed(schema: &Value) {
    if let Some(values) = schema["enum"].as_array() {
        assert!(!values.is_empty());
        for (index, value) in values.iter().enumerate() {
            assert!(!values[..index].contains(value));
        }
    }
    if schema["type"] == "object" {
        assert_eq!(schema["additionalProperties"], false);
        let fields = schema["properties"].as_object().unwrap();
        assert_eq!(schema["required"].as_array().unwrap().len(), fields.len());
    }
    assert!(schema.get("$ref").is_none());
    match schema {
        Value::Object(map) => {
            for v in map.values() {
                closed(v)
            }
        }
        Value::Array(rows) => {
            for v in rows {
                closed(v)
            }
        }
        _ => {}
    }
}

#[test]
fn a_bound_page_function_only_needs_an_operation_and_current_values() {
    let input = json!({"allow_learning":false,"pages":[{"id":"page-1","fields":[{"key":"term","type":"text"}],
        "capabilities":[{"id":"verified-series","mode":"query","inputs":["term"],"checks":["term","date"],"outputs":["Series links"]}]}]});
    let request = request("site_plan", input.clone());
    assert_eq!(request["tools"][0]["function"]["name"], page_call::NAME);
    closed(&request["tools"][0]["function"]["parameters"]);
    let group = json!({"use":1,"inputs":{"term":"CPI"},"checks":{"term":"CPI","date":null}});
    let result = decode_with_input(
        &request,
        &reply("query_page", json!([group])),
        "site_plan",
        &input,
    )
    .unwrap();
    assert_eq!(result["pages"][0]["page_id"], "page-1");
    let query = &result["pages"][0]["queries"][0];
    assert_eq!(query["capability_id"], "verified-series");
    assert_eq!(query["constraints"], json!({"term":"CPI"}));
    let mut invalid = group.clone();
    invalid["use"] = json!(2);
    let error = decode_with_input(
        &request,
        &reply("query_page", json!([group, invalid])),
        "site_plan",
        &input,
    )
    .unwrap_err();
    assert_eq!(
        error.details["_rejected_result"]["pages"][0]["queries"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let skipped = decode_with_input(
        &request,
        &reply("query_page", json!({"unavailable":"No price data"})),
        "site_plan",
        &input,
    )
    .unwrap();
    assert_eq!(skipped["pages"][0]["applicable"], false);
}
#[test]
fn all_internal_stages_have_closed_strict_tools_and_validate_real_shapes() {
    for (task, input, output) in [
        (
            "rewrite",
            json!({}),
            json!({"queries":["Guangzhou forecast"]}),
        ),
        (
            "score",
            json!({}),
            json!({"scores":[{"candidate_id":"c1","relevant":true,"score":90}]}),
        ),
        (
            "segments",
            json!({}),
            json!({"source_id":"s1","segment_id":"p1","relevant":true,"summary":"Rain"}),
        ),
        ("segments", json!({"passages":[]}), json!({"passages":[]})),
        (
            "compress",
            json!({}),
            json!({"summary":"Rain","citations":[]}),
        ),
        (
            "synthesis",
            json!({}),
            json!({"summary":"Rain","citations":[]}),
        ),
        (
            "synthesis",
            json!({"mode":"whole_sources"}),
            json!({"summary":"","citations":[],"passages":[]}),
        ),
        ("cache_summary", json!({}), json!({"summary":"Rain"})),
        (
            "site_understand",
            json!({}),
            json!({"category_ids":[],"targets":[]}),
        ),
        ("site_plan", json!({}), json!({"pages":[]})),
        (
            "site_analyze",
            json!({}),
            json!({"title":"Weather","category":{"name":"Weather","description":"Forecast"},"country":"CN","auth_needed":false,"fields":[],"result_fields":[]}),
        ),
        (
            "site_step",
            json!({}),
            json!({"action":{"action":"read","ref":null},"parameter_refs":null}),
        ),
        (
            "site_login_step",
            json!({}),
            json!({"action":"handoff","ref":null}),
        ),
    ] {
        let req = request(task, input);
        closed(&req["tools"][0]["function"]["parameters"]);
        assert_eq!(req["tools"][0]["function"]["strict"], true);
        let expected = match task {
            "site_step" => json!({"action":{"action":"read"}}),
            "site_login_step" => json!({"action":"handoff"}),
            _ => output.clone(),
        };
        assert_eq!(decode(&req, &reply(task, output), task).unwrap(), expected);
    }
}
#[test]
fn rejects_text_only_unexpected_multiple_and_truncated_calls() {
    let req = request("rewrite", json!({}));
    let good = reply("rewrite", json!({"queries":["rain"]}));
    let mut wrong = good.clone();
    wrong["choices"][0]["message"]["tool_calls"][0]["function"]["name"] = json!("oas_site_step");
    let mut many = good.clone();
    let call = many["choices"][0]["message"]["tool_calls"][0].clone();
    many["choices"][0]["message"]["tool_calls"]
        .as_array_mut()
        .unwrap()
        .push(call);
    let mut truncated = good.clone();
    truncated["choices"][0]["finish_reason"] = json!("length");
    for invalid in [
        json!({"choices":[{"message":{"content":"{\"queries\":[\"rain\"]}"}}]}),
        wrong,
        many,
        truncated,
        reply("rewrite", json!({"queries":[1]})),
    ] {
        assert_eq!(
            decode(&req, &invalid, "rewrite").unwrap_err().code,
            "MODEL_FORMAT_INVALID"
        );
    }
}
#[test]
fn weather_planning_malformed_group_is_rejected_and_corrected_entries_are_typed() {
    let req = request("site_plan", json!({}));
    let query = json!({"mode":"read","parameters":[],"constraints":[{"key":"city","value":"广州"},{"key":"date","value":"2026-12-02"}],"requested_outputs":["天气","气温"]});
    let plan = json!({"pages":[{"page_id":"weather","applicable":true,"reason":"Forecast detail","queries":[query]}]});
    let mut malformed = plan.clone();
    malformed["pages"][0]["queries"]
        .as_array_mut()
        .unwrap()
        .push(json!("requested_outputs"));
    let rejected = decode(&req, &reply("site_plan", malformed), "site_plan").unwrap_err();
    let candidate = &rejected.details["_rejected_result"]["pages"][0]["queries"][0];
    assert_eq!(
        candidate["constraints"],
        json!({"city":"广州","date":"2026-12-02"})
    );
    assert_eq!(
        rejected.details["_rejected_result"]["pages"][0]["queries"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let value = decode(&req, &reply("site_plan", plan), "site_plan").unwrap();
    assert_eq!(value["pages"][0]["queries"][0]["parameters"], json!({}));
    assert_eq!(
        value["pages"][0]["queries"][0]["constraints"],
        json!({"city":"广州","date":"2026-12-02"})
    );
}
#[test]
fn duplicate_dynamic_fields_and_forbidden_browser_actions_cannot_dispatch() {
    let req = request("site_understand", json!({}));
    let value = json!({"category_ids":[],"targets":[{"location":"York","location_kind":"place","country":"GB","country_explicit":true,"question":"Weather","constraints":[{"key":"city","value":"York"},{"key":"city","value":"Bath"}]}]});
    assert_eq!(
        decode(&req, &reply("site_understand", value), "site_understand")
            .unwrap_err()
            .details["reason"],
        "duplicate_map_key"
    );
    let req = request("site_step", json!({}));
    for action in ["credential", "purchase", "execute_script", "finish"] {
        assert!(
            decode(
                &req,
                &reply(
                    "site_step",
                    json!({"action":{"action":action},"parameter_refs":null})
                ),
                "site_step"
            )
            .is_err()
        );
    }
    let req = request("site_login_step", json!({}));
    let error = decode(
        &req,
        &reply(
            "site_login_step",
            json!({"action":"password","ref":"doc:1","password":"private-canary"}),
        ),
        "site_login_step",
    )
    .unwrap_err();
    assert!(!format!("{error:?}").contains("private-canary"));
}

#[test]
fn script_operations_keep_scope_optional_inputs_and_author_validation_in_planning() {
    let page = json!({"id":"node","name":"Forecast","fields":[{"key":"city","type":"text","required":true},{"key":"units","type":"enum","required":false,"choices":["C","F"]}],"capabilities":[{"id":"js_node","mode":"query","inputs":["city","units"],"required_inputs":["city"],"checks":[],"outputs":["Forecast"],"description":"Current forecast; historical data is unavailable","validation":"script_author"}]});
    let schema = page_call::definition(&page);
    closed(&schema["function"]["parameters"]);
    let result = json!({"result":[{"use":1,"inputs":{"city":"Tokyo","units":null},"checks":{}}]});
    assert!(jsonschema::is_valid(
        &schema["function"]["parameters"],
        &result
    ));
    let expanded = page_call::expand(&page, &result["result"]).unwrap();
    assert_eq!(
        expanded["pages"][0]["queries"][0]["parameters"],
        json!({"city":"Tokyo"})
    );
    assert_eq!(
        expanded["pages"][0]["queries"][0]["constraints"],
        json!({"city":"Tokyo"})
    );
    let messages = page_call::messages(&json!({"query":"Tokyo weather"}), &page);
    let prompt: Value = serde_json::from_str(messages[1]["content"].as_str().unwrap()).unwrap();
    assert_eq!(prompt["operations"][0]["validation"], "script_author");
    assert_eq!(
        prompt["operations"][0]["description"],
        page["capabilities"][0]["description"]
    );
}
