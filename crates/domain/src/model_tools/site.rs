use super::*;

fn action() -> Value {
    let variants = vec![
        object(&[
            ("action", choice(&["fill", "select"])),
            ("ref", text()),
            ("value", scalar()),
        ]),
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
    let mut batch = array(variants[0].clone());
    batch["minItems"] = json!(1);
    batch["maxItems"] = json!(8);
    let single = object(&[
        ("action", json!({"anyOf":variants})),
        ("parameter_refs", nullable(entries(text()))),
    ]);
    let batch = object(&[
        ("actions", batch),
        ("parameter_refs", nullable(entries(text()))),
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
    json!({"anyOf":[single,batch,finish]})
}
pub(super) fn schema(task: &str) -> Result<Value> {
    let success = match task {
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
        "site_plan" => object(&[(
            "pages",
            array(object(&[
                ("page_id", text()),
                ("applicable", boolean()),
                ("reason", text()),
                (
                    "queries",
                    array(object(&[
                        ("mode", choice(&["read", "query"])),
                        ("parameters", entries(scalar())),
                        ("constraints", entries(scalar())),
                        ("requested_outputs", array(text())),
                    ])),
                ),
            ])),
        )]),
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
                    ("choices", array(text())),
                    ("ref", text()),
                ])),
            ),
            ("result_fields", array(text())),
        ]),
        "site_step" => action(),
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
    let pages=value["pages"].as_array().into_iter().flatten().take(16).filter_map(|page| {
        let id=page["page_id"].as_str().filter(|s|!s.is_empty()&&s.len()<=128)?;
        if page["applicable"]!=true {return None;}
        let queries=page["queries"].as_array().into_iter().flatten().take(64).filter_map(|q| {
            let mode=q["mode"].as_str().filter(|m|["read","query"].contains(m))?;
            let mut parameters=q["parameters"].clone();let mut constraints=q["constraints"].clone();
            map(&mut parameters).ok()?;map(&mut constraints).ok()?;
            Some(json!({"mode":mode,"parameters":parameters,"constraints":constraints,"requested_outputs":q["requested_outputs"]}))
        }).collect::<Vec<_>>();
        Some(json!({"page_id":id,"applicable":true,"queries":queries}))
    }).collect::<Vec<_>>();
    json!({"pages":pages})
}
