use super::*;

fn enumeration(values: Vec<Value>) -> Value {
    json!({"type":"string","enum":values})
}
fn action(input: &Value) -> Value {
    let parameters = input["parameters"].as_object();
    let keys = parameters
        .into_iter()
        .flatten()
        .map(|(key, _)| json!(key))
        .collect::<Vec<_>>();
    let controls = input["observation"]["controls"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| crate::site_view::is_parameter_control(c))
        .filter(|c| {
            c["allowed_actions"]
                .as_array()
                .is_none_or(|actions| !actions.is_empty())
        })
        .filter(|c| crate::site_flow::locator(&input["observation"], &c["ref"]).is_ok())
        .collect::<Vec<_>>();
    let refs = controls
        .iter()
        .filter_map(|c| c["ref"].as_str().map(|s| json!(s)))
        .collect::<Vec<_>>();
    let mut values = Vec::new();
    for kind in ["string", "number"] {
        let candidates = parameters
            .into_iter()
            .flatten()
            .map(|(_, value)| value)
            .filter(|v| {
                if *v == "[REDACTED]" {
                    return false;
                }
                if kind == "string" {
                    v.is_string()
                } else {
                    v.is_number()
                }
            })
            .cloned()
            .collect::<Vec<_>>();
        let mut choices = Vec::new();
        for value in candidates {
            if !choices.contains(&value) {
                choices.push(value);
            }
        }
        if !choices.is_empty() {
            values.push(json!({"type":kind,"enum":choices}));
        }
    }
    let binding = if keys.is_empty() || refs.is_empty() {
        json!({"type":"null"})
    } else {
        let mut entries = array(object(&[
            ("key", enumeration(keys)),
            ("value", enumeration(refs.clone())),
        ]));
        entries["maxItems"] = json!(64);
        nullable(entries)
    };
    let mut fill_variants = Vec::new();
    if !values.is_empty() {
        for operation in ["fill", "select"] {
            let targets = controls
                .iter()
                .filter(|c| {
                    c["allowed_actions"].as_array().map_or_else(
                        || {
                            if operation == "select" {
                                c["tag"] == "select"
                            } else {
                                c["tag"] != "select" && c["readonly"] != true
                            }
                        },
                        |actions| actions.iter().any(|a| a == operation),
                    )
                })
                .filter_map(|c| c["ref"].as_str().map(|s| json!(s)))
                .collect::<Vec<_>>();
            if !targets.is_empty() {
                fill_variants.push(object(&[
                    ("action", choice(&[operation])),
                    ("ref", enumeration(targets)),
                    ("value", json!({"anyOf":values})),
                ]));
            }
        }
    }
    let mut variants = vec![
        object(&[
            ("action", choice(&["click"])),
            ("ref", text()),
            ("purpose", choice(&["choose", "submit", "expand", "next"])),
        ]),
        object(&[("action", choice(&["submit"])), ("ref", text())]),
        object(&[("action", choice(&["read"])), ("ref", nullable(text()))]),
        object(&[
            ("action", choice(&["scroll"])),
            ("value", json!({"type":"integer"})),
        ]),
        object(&[("action", choice(&["navigate"])), ("url", text())]),
    ];
    // Finish is a separate result variant requiring evidence, never a bare action.
    variants.extend(fill_variants.iter().cloned());
    let single = object(&[
        ("action", json!({"anyOf":variants})),
        ("parameter_refs", binding.clone()),
    ]);
    let finish = object(&[
        ("action", object(&[("action", choice(&["finish"]))])),
        (
            "facts",
            array(object(&[
                ("field", text()),
                ("value", scalar()),
                ("ref", text()),
            ])),
        ),
        ("content_refs", array(text())),
        ("empty", boolean()),
        ("empty_ref", nullable(text())),
    ]);
    let mut results = vec![single, finish];
    if !fill_variants.is_empty() {
        let mut batch = array(json!({"anyOf":fill_variants}));
        batch["minItems"] = json!(1);
        batch["maxItems"] = json!(8);
        results.push(object(&[("actions", batch), ("parameter_refs", binding)]));
    }
    json!({"anyOf":results})
}
fn bound_entries(keys: &Value, require_all: bool) -> Value {
    let mut fields = entries(scalar());
    let keys = keys.as_array().cloned().unwrap_or_default();
    fields["maxItems"] = json!(keys.len());
    if require_all {
        fields["minItems"] = json!(keys.len());
    }
    if !keys.is_empty() {
        fields["items"]["properties"]["key"] = enumeration(keys);
    }
    fields
}

fn planned_queries(input: &Value) -> Value {
    let capabilities = input["pages"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|page| page["capabilities"].as_array().into_iter().flatten());
    let mut variants: Vec<_> = capabilities
        .map(|cap| {
            object(&[
                ("capability_id", enumeration(vec![cap["id"].clone()])),
                ("mode", enumeration(vec![cap["mode"].clone()])),
                (
                    "parameters",
                    if cap["validation"] == "platform_collection" {
                        let mut fields = bound_entries(&cap["inputs"], false);
                        fields["minItems"] =
                            json!(cap["required_inputs"].as_array().map_or(0, Vec::len));
                        fields
                    } else {
                        bound_entries(&cap["inputs"], true)
                    },
                ),
                (
                    "constraints",
                    if cap["validation"] == "platform_collection" {
                        entries(scalar())
                    } else {
                        bound_entries(&cap["checks"], false)
                    },
                ),
                ("requested_outputs", array(text())),
            ])
        })
        .collect();
    let mut open = vec![
        ("mode", choice(&["read", "query"])),
        ("parameters", entries(scalar())),
        ("constraints", entries(scalar())),
        ("requested_outputs", array(text())),
    ];
    if variants.is_empty() {
        return array(object(&open));
    }
    if input["allow_learning"] == true {
        open.push(("capability_id", json!({"type":"null"})));
        variants.push(object(&open));
    }
    array(json!({"anyOf":variants}))
}

/// Both function-argument envelopes carry the same strictly typed list.
/// Define it once, including the bindings of each verified capability.
pub(super) fn plan_parameters(input: &Value) -> Value {
    let pages = array(object(&[
        ("page_id", text()),
        ("applicable", boolean()),
        ("reason", text()),
        ("queries", planned_queries(input)),
    ]));
    object(&[(
        "result",
        json!({"anyOf":[
            pages, object(&[("pages",pages.clone())]), object(&[("error",text())])
        ]}),
    )])
}

pub(super) fn schema(task: &str, input: &Value) -> Result<Value> {
    let success = match task {
        "site_resolve_option" => object(&[
            ("status", choice(&["selected", "ambiguous", "not_found"])),
            (
                "selector",
                if input["candidates"].as_array().is_none_or(|a| a.is_empty()) {
                    json!({"type":"null"})
                } else {
                    nullable(enumeration(
                        input["candidates"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .map(|c| c["selector"].clone())
                            .collect(),
                    ))
                },
            ),
            ("reason", text()),
            ("search_text", nullable(text())),
        ]),
        "site_collect" => {
            let refs = input["observation"]["regions"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|r| r["ref"].clone())
                .collect::<Vec<_>>();
            let mut selected = array(enumeration(refs));
            selected["minItems"] = json!(1);
            selected["maxItems"] = json!(20);
            selected["uniqueItems"] = json!(true);
            object(&[
                ("region_refs", selected),
                (
                    "max_records",
                    nullable(json!({"type":"integer","minimum":1,"maximum":500})),
                ),
                ("reason", text()),
            ])
        }
        "site_answer" => {
            let refs = input["documents"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|r| r["id"].clone())
                .collect::<Vec<_>>();
            let citations = array(enumeration(refs));
            let conditions = input["constraints"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(key, value)| {
                    let kind = if value.is_string() {
                        "string"
                    } else if value.is_boolean() {
                        "boolean"
                    } else {
                        "number"
                    };
                    object(&[
                        ("field", enumeration(vec![json!(key)])),
                        ("value", json!({"type":kind,"enum":[value]})),
                        ("source_ids", citations.clone()),
                    ])
                })
                .collect::<Vec<_>>();
            let mut checks = array(if conditions.is_empty() {
                object(&[
                    ("field", text()),
                    ("value", scalar()),
                    ("source_ids", citations.clone()),
                ])
            } else {
                json!({"anyOf":conditions})
            });
            checks["maxItems"] = json!(
                input["constraints"]
                    .as_object()
                    .map_or(0, serde_json::Map::len)
            );
            let wanted = input["requested_outputs"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let mut outputs = array(object(&[
                (
                    "name",
                    if wanted.is_empty() {
                        text()
                    } else {
                        enumeration(wanted.clone())
                    },
                ),
                ("source_ids", citations.clone()),
            ]));
            outputs["maxItems"] = json!(wanted.len());
            object(&[
                ("supported", boolean()),
                ("answer", text()),
                ("citations", citations.clone()),
                ("conditions", checks),
                ("outputs", outputs),
                ("missing", array(text())),
                ("empty", boolean()),
                ("scope", text()),
            ])
        }
        "site_understand" => object(&[
            ("category_ids", array(text())),
            (
                "targets",
                array(object(&[
                    ("location", text()),
                    (
                        "location_kind",
                        choice(&["place", "market", "station", "identifier", "route"]),
                    ),
                    ("country", text()),
                    ("country_explicit", boolean()),
                    ("constraints", entries(scalar())),
                    ("question", text()),
                ])),
            ),
        ]),
        "site_analyze" => object(&[
            ("title", text()),
            (
                "category",
                object(&[("name", text()), ("description", text())]),
            ),
            ("country", text()),
            ("auth_needed", boolean()),
            (
                "fields",
                array(object(&[
                    ("key", text()),
                    ("label", text()),
                    ("type", choice(&["text", "date", "number", "enum"])),
                    ("required", boolean()),
                    (
                        "choices",
                        nullable(array(
                            json!({"anyOf":[text(),object(&[("value",text()),("label",text())])]}),
                        )),
                    ),
                    (
                        "contract",
                        nullable(object(&[
                            ("description", text()),
                            ("semantic_type", text()),
                            (
                                "source",
                                choice(&["free_text", "static", "dynamic", "cascade"]),
                            ),
                            ("depends_on", array(text())),
                            ("minimum", nullable(json!({"type":"number"}))),
                            ("maximum", nullable(json!({"type":"number"}))),
                            ("min_date", nullable(text())),
                            ("max_date", nullable(text())),
                            ("min_day_offset", nullable(json!({"type":"integer"}))),
                            ("max_day_offset", nullable(json!({"type":"integer"}))),
                        ])),
                    ),
                    ("ref", text()),
                ])),
            ),
            ("result_fields", array(text())),
        ]),
        "site_step" => action(input),
        "site_login_step" => {
            return Ok(object(&[
                (
                    "action",
                    choice(&[
                        "username",
                        "password",
                        "open_sign_in",
                        "choose_mode",
                        "send_sms",
                        "agreement",
                        "submit",
                        "wait",
                        "finish_check",
                        "handoff",
                    ]),
                ),
                ("ref", nullable(text())),
            ]));
        }
        _ => return Err(Error::invalid("task")),
    };
    Ok(json!({"anyOf":[success,object(&[("error",text())])]}))
}

pub(super) fn normalize(task: &str, value: &mut Value) -> Result<()> {
    if task == "site_plan" && value.is_array() {
        *value = json!({"pages":value.take()});
    }
    if value["error"].is_string() {
        return Ok(());
    }
    match task {
        "site_understand" => {
            for target in value["targets"].as_array_mut().into_iter().flatten() {
                map(&mut target["constraints"])?;
            }
        }
        "site_plan" => {
            for page in value["pages"].as_array_mut().into_iter().flatten() {
                for query in page["queries"].as_array_mut().into_iter().flatten() {
                    map(&mut query["parameters"])?;
                    map(&mut query["constraints"])?;
                }
            }
        }
        "site_step" => {
            if value["parameter_refs"].is_array() {
                map(&mut value["parameter_refs"])?;
            } else if let Some(v) = value.as_object_mut() {
                v.remove("parameter_refs");
            }
        }
        _ => {}
    }
    // Nullable optional refs are absent internally, preserving existing action checks.
    if let Some(v) = value.get_mut("action").and_then(Value::as_object_mut) {
        v.retain(|_, v| !v.is_null());
    }
    if task == "site_login_step" && value["ref"].is_null() {
        value.as_object_mut().unwrap().remove("ref");
    }
    Ok(())
}

/// Rejected arguments are never executed. Only complete, named plan calls can
/// contribute bounded candidates for the application's correction-retention
/// check; that check still validates each candidate against its webpage.
pub(super) fn query_candidates(value: &Value) -> Value {
    let pages=value.as_array().or_else(||value["pages"].as_array()).into_iter().flatten().take(16).filter_map(|page| {
        let id=page["page_id"].as_str().filter(|s|!s.is_empty()&&s.len()<=128)?;
        if page["applicable"]!=true {return None;}
        let queries=page["queries"].as_array().into_iter().flatten().take(64).filter_map(|q| {
            let mode=q["mode"].as_str().filter(|m|["read","query"].contains(m))?;
            let mut parameters=q["parameters"].clone();let mut constraints=q["constraints"].clone();
            map(&mut parameters).ok()?;map(&mut constraints).ok()?;
            Some(json!({"mode":mode,"parameters":parameters,"constraints":constraints,"requested_outputs":q["requested_outputs"],"capability_id":q["capability_id"]}))
        }).collect::<Vec<_>>();
        Some(json!({"page_id":id,"applicable":true,"queries":queries}))
    }).collect::<Vec<_>>();
    json!({"pages":pages})
}
