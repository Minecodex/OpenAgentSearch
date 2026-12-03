use super::*;

pub const NAME: &str = "oas_query_page";

pub fn page<'a>(task: &str, input: &'a Value) -> Option<&'a Value> {
    let [page] = input["pages"].as_array()?.as_slice() else {
        return None;
    };
    (task == "site_plan"
        && input["allow_learning"] == false
        && page["id"].is_string()
        && page["capabilities"]
            .as_array()
            .is_some_and(|c| !c.is_empty()))
    .then_some(page)
}

fn bindings(keys: &Value, page: &Value, inputs: bool) -> Value {
    let fields = keys
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|key| {
            let declared = page["fields"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|f| f["key"] == key);
            let kind = match declared.map(|f| f["type"].as_str()) {
                Some(Some("number")) => json!({"type":"number"}),
                Some(Some("enum")) if inputs => {
                    json!({"type":"string","enum":declared.unwrap()["choices"]})
                }
                Some(_) => text(),
                None => scalar(),
            };
            (key, if inputs { kind } else { nullable(kind) })
        })
        .collect::<Vec<_>>();
    object(&fields)
}

pub fn definition(page: &Value) -> Value {
    let variants = page["capabilities"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .map(|(index, op)| {
            object(&[
                ("use", json!({"type":"integer","enum":[index+1]})),
                ("inputs", bindings(&op["inputs"], page, true)),
                ("checks", bindings(&op["checks"], page, false)),
            ])
        })
        .collect::<Vec<_>>();
    let mut calls = array(json!({"anyOf":variants}));
    calls["minItems"] = json!(1);
    calls["maxItems"] = json!(64);
    let schema = object(&[(
        "result",
        json!({"anyOf":[calls,object(&[("unavailable",text())])]}),
    )]);
    json!({"type":"function","function":{"name":NAME,"strict":true,"description":"Call verified operations on the selected webpage with the current inputs and checks.","parameters":schema}})
}

pub fn messages(input: &Value, page: &Value) -> Value {
    let operations=page["capabilities"].as_array().unwrap().iter().enumerate().map(|(i,op)|json!({
        "use":i+1,"mode":op["mode"],"inputs":op["inputs"],"checks":op["checks"],"returns":op["outputs"]
    })).collect::<Vec<_>>();
    let mut data = json!({"query":input["query"],"region":input["region"],"reference_time":input["current_time"].as_str().or_else(||input["local_time"].as_str()),
        "reference_date":input["reference_date"],"target_conditions":page["target_constraints"],
        "page":{"name":page["name"],"url":page["url"],"fields":page["fields"]},"operations":operations});
    if let Some(correction) = input.get("_correction") {
        let ops = page["capabilities"].as_array().unwrap();
        let retained = correction["retain_groups"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|g| {
                let n = ops.iter().position(|op| op["id"] == g["capability_id"])?;
                let checks = ops[n]["checks"]
                    .as_array()?
                    .iter()
                    .filter_map(Value::as_str)
                    .map(|k| (k.to_owned(), g["constraints"][k].clone()))
                    .collect::<serde_json::Map<_, _>>();
                Some(json!({"use":n+1,"inputs":g["parameters"],"checks":checks}))
            })
            .collect::<Vec<_>>();
        data["correction"] = json!({"invalid":correction["invalid"],"keep":retained,
            "instruction":"重新调用本函数，保留 keep 中每个已有效的查询组，补全其余分组。"});
    }
    crate::privacy::redact(&mut data, &[]);
    json!([{"role":"system","content":"选用一个网页已有的只读操作。只调用 oas_query_page。result 是一组或多组 {use, inputs, checks} 的数组。use 填操作编号，inputs 直接按字段名填本次表单值，checks 按字段名填需要在结果中查证的条件，未要求的核验项填 null。read 操作的 inputs 填 {}。保留目标条件，今天按参考日期核验，多个日期分组。输出说明只用来选操作，原问题用于最后总结。确实无法查询时用 {\"result\":{\"unavailable\":\"具体原因\"}}。"},
        {"role":"user","content":data.to_string()}])
}

fn group(page: &Value, call: &Value) -> Option<Value> {
    let index = usize::try_from(call["use"].as_u64()?)
        .ok()?
        .checked_sub(1)?;
    let op = page["capabilities"].as_array()?.get(index)?;
    let checks = call["checks"]
        .as_object()?
        .iter()
        .filter(|(_, v)| !v.is_null())
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect::<serde_json::Map<_, _>>();
    Some(
        json!({"mode":op["mode"],"parameters":call["inputs"],"constraints":checks,
        "requested_outputs":op["outputs"].as_array().cloned().unwrap_or_default(),"capability_id":op["id"]}),
    )
}

pub fn expand(page: &Value, result: &Value) -> Result<Value> {
    let (groups, reason) = if let Some(reason) = result["unavailable"].as_str() {
        (vec![], reason)
    } else {
        let mut groups = result
            .as_array()
            .ok_or_else(|| format_error("expected_operation_calls"))?
            .iter()
            .map(|call| group(page, call).ok_or_else(|| format_error("unknown_page_operation")))
            .collect::<Result<Vec<_>>>()?;
        let mut seen = std::collections::HashSet::new();
        groups.retain(|g| seen.insert(g.to_string()));
        (groups, "")
    };
    Ok(
        json!({"pages":[{"page_id":page["id"],"applicable":!groups.is_empty(),"reason":reason,"queries":groups}]}),
    )
}

pub fn candidates(page: &Value, schema: &Value, result: &Value) -> Value {
    let items = &schema["properties"]["result"]["anyOf"][0]["items"];
    let Ok(validator) = jsonschema::validator_for(items) else {
        return Value::Null;
    };
    let accepted = result
        .as_array()
        .into_iter()
        .flatten()
        .take(64)
        .filter(|call| validator.is_valid(call))
        .cloned()
        .collect::<Vec<_>>();
    expand(page, &Value::Array(accepted)).unwrap_or(Value::Null)
}
