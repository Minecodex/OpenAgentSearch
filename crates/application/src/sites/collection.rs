use super::*;
use std::collections::HashSet;

#[derive(Clone, Copy)]
pub(super) struct NodeCollection<'a> {
    pub page: &'a Value,
    pub parameters: &'a Value,
    pub constraints: &'a Value,
    pub question: &'a str,
    pub scope: &'a Value,
    pub call: &'a str,
    pub actions: &'a [Value],
    pub receipt: &'a Value,
}

pub(super) struct NodeCollected {
    pub result: Value,
    pub archive: Value,
}

fn answer_fields(page: &Value, parameters: &Value) -> Value {
    json!(page["fields"].as_array().into_iter().flatten().map(|f| {
        let selected=f["contract"]["options"].as_array().into_iter().flatten().filter(|o|Some(&o["value"])==parameters.get(f["key"].as_str().unwrap_or(""))).cloned().collect::<Vec<_>>();
        json!({"key":f["key"],"label":f["label"],"type":f["type"],"contract":{"description":f["contract"]["description"],"semantic_type":f["contract"]["semantic_type"],"options":selected,"options_scope":"selected_input_only"}})
    }).collect::<Vec<_>>())
}
fn input_receipts(actions: &[Value]) -> Value {
    let mut latest = std::collections::BTreeMap::new();
    for action in actions {
        if matches!(action["method"].as_str(), Some("fill" | "type" | "select")) {
            let control = &action["control"];
            if let Some(selector) = control["selector"].as_str() {
                latest.insert(selector.to_owned(),json!({"selector":selector,"label":control["label"],"method":action["method"],"actual_value":action["actual_value"],"value_matches":action["value_matches"],"error":action["error"]}));
            }
        }
    }
    json!(latest.into_values().collect::<Vec<_>>())
}

fn candidate_receipts(actions: &[Value]) -> Value {
    let mut latest = std::collections::BTreeMap::new();
    for action in actions {
        let resolution = &action["candidate_resolution"];
        if let Some(field) = resolution["field"].as_str().or_else(|| {
            (action["method"] == "resolveOption")
                .then(|| action["args"][0].as_str())
                .flatten()
        }) {
            if action["error"].is_null() && resolution["status"] == "selected" {
                latest.insert(field.to_owned(), resolution.clone());
            } else {
                latest.remove(field);
            }
        }
    }
    json!(latest.into_values().collect::<Vec<_>>())
}

fn bind_written_controls(observation: &mut Value, actions: &[Value]) {
    let written: HashSet<_> = actions
        .iter()
        .filter(|a| {
            a["error"].is_null() && matches!(a["method"].as_str(), Some("fill" | "type" | "select"))
        })
        .filter_map(|a| a["control"]["selector"].as_str())
        .collect();
    if let Some(controls) = observation["query_values"].as_array_mut() {
        for control in controls {
            if control["selector"]
                .as_str()
                .is_some_and(|s| written.contains(s))
            {
                control["written_by_module"] = json!(true);
            }
        }
    }
}

fn references(value: &Value, ids: &HashSet<&str>) -> bool {
    value.as_array().is_some_and(|refs| {
        !refs.is_empty()
            && refs
                .iter()
                .all(|r| r.as_str().is_some_and(|id| ids.contains(id)))
    })
}

fn query_fields_changed(before: &Value, after: &Value) -> bool {
    before
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| v["matches_query"] == true || v["written_by_module"] == true)
        .any(|bound| {
            after.as_array().is_none_or(|fields| {
                !fields.iter().any(|current| {
                    current["selector"] == bound["selector"]
                        && current["value"] == bound["value"]
                        && current["checked"] == bound["checked"]
                })
            })
        })
}

fn answer_valid(value: &Value, documents: &[Value], constraints: &Value, outputs: &Value) -> bool {
    if value["error"].is_string() || value["supported"] == false {
        return true;
    }
    let ids: HashSet<_> = documents.iter().filter_map(|d| d["id"].as_str()).collect();
    if value["supported"] != true
        || value["missing"].as_array().is_none_or(|a| !a.is_empty())
        || value["answer"]
            .as_str()
            .is_none_or(|s| s.trim().is_empty() || s.len() > 40000)
        || !references(&value["citations"], &ids)
    {
        return false;
    }
    let conditions = value["conditions"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut seen = HashSet::new();
    if !conditions.iter().all(|c| {
        c["field"].as_str().is_some_and(|key| {
            seen.insert(key)
                && constraints.get(key) == Some(&c["value"])
                && references(&c["source_ids"], &ids)
        })
    }) {
        return false;
    }
    if constraints
        .as_object()
        .is_none_or(|c| c.len() != seen.len())
    {
        return false;
    }
    let actual = value["outputs"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let wanted = outputs.as_array().map(Vec::as_slice).unwrap_or_default();
    let mut names = HashSet::new();
    actual.iter().all(|o| {
        o["name"].as_str().is_some_and(|name| {
            names.insert(name) && wanted.contains(&o["name"]) && references(&o["source_ids"], &ids)
        })
    }) && (value["empty"] == true || names.len() == wanted.len())
}

fn selection_reason(characters: usize, fits_model: bool) -> Option<&'static str> {
    if characters > oas_domain::site_node::PAGE_CHARACTER_LIMIT {
        Some("character_limit")
    } else if !fits_model {
        Some("model_context")
    } else {
        None
    }
}

fn captured_documents(
    captured: &Value,
    original: &Value,
    call: &str,
    limit: usize,
) -> Result<Vec<Value>> {
    let rows = captured["documents"]
        .as_array()
        .filter(|r| !r.is_empty())
        .ok_or_else(|| sites::failed("SITE_RESULT_UNVERIFIED"))?;
    let mut length = 0;
    let mut documents = Vec::new();
    for row in rows {
        if row["generation"] != original["generation"] || row["url"] != original["url"] {
            return Err(sites::failed("SITE_DOCUMENT_CHANGED"));
        }
        let text = row["text"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| sites::failed("SITE_RESULT_UNVERIFIED"))?;
        if row["markdown"].as_str().is_none_or(|s| s.trim().is_empty()) {
            return Err(sites::failed("SITE_RESULT_UNVERIFIED"));
        }
        length += text.chars().count();
        if length > limit {
            return Err(oas_domain::site_node::failure("SITE_NODE_LIMIT"));
        }
        documents.push(json!({"id":format!("{call}:{}",documents.len()),"url":row["url"],"title":original["title"],"selector":row["selector"],"ref":row["ref"],
            "generation":row["generation"],"text":text,"markdown":row["markdown"],"date_contexts":row["date_contexts"],"truncated":row["truncated"],"full_chars":row["full_chars"],
            "total_rows":row["total_rows"],"record_limit":row["record_limit"],"graphics":row["graphics"],"captured_at":chrono::Utc::now()}));
    }
    Ok(documents)
}

fn collection_summary(
    context: NodeCollection<'_>,
    observation: &Value,
    documents: &[Value],
    selected: &Value,
    page_characters: usize,
    mode: &str,
    trigger: Option<&str>,
) -> Value {
    json!({"owner":"platform","capability_scope":context.scope,"capability_contract":context.page["_node_override"].get("scope").unwrap_or(&context.page["node"]["scope"]),"selection_mode":mode,"selection_reason":trigger,
        "page_characters":page_characters,"character_limit":oas_domain::site_node::PAGE_CHARACTER_LIMIT,"selected_regions":selected["region_refs"],"reason":selected["reason"],
        "document_count":documents.len(),"characters":documents.iter().filter_map(|d|d["text"].as_str()).map(|s|s.chars().count()).sum::<usize>(),
        "candidate_outline_truncated":mode!="full_page"&&(observation["truncated"]==true||selected["_observation_reduced"]==true),
        "requested_record_limit":selected["max_records"],"material_truncated":documents.iter().any(|d|d["truncated"]==true)})
}

impl Run<'_> {
    pub(super) async fn node_trial_progress(&self, page: &Value, value: Value) -> Result<()> {
        if page["_node_formal_trial"] == true {
            self.site_io("task_progress", &json!({"progress":value}))
                .await?;
        }
        Ok(())
    }

    pub(super) async fn site_collect_node(
        &self,
        handle: &Value,
        context: NodeCollection<'_>,
    ) -> Result<NodeCollected> {
        let NodeCollection {
            page,
            parameters,
            constraints,
            question,
            scope,
            call,
            actions: _,
            receipt: _,
        } = context;
        let debug = page["_node_debug"] == true;
        self.node_trial_progress(page, json!({"phase":"collecting"}))
            .await?;
        let values = json!(
            parameters
                .as_object()
                .into_iter()
                .flatten()
                .chain(constraints.as_object().into_iter().flatten())
                .map(|(_, v)| v.clone())
                .collect::<Vec<_>>()
        );
        let mut observation = self
            .site_command(
                handle,
                "node_op",
                json!({"method":"_capture","args":[null,{"values":values,"outline":false}]}),
            )
            .await?;
        bind_written_controls(&mut observation, context.actions);
        let mut captured = self.site_command(handle,"node_op",json!({"method":"_capture_page","args":[null,{"generation":observation["generation"]}]})).await?;
        let page_characters = captured["page_characters"]
            .as_u64()
            .ok_or_else(|| sites::failed("SITE_RESULT_UNVERIFIED"))?
            as usize;
        let mut documents = captured_documents(
            &captured,
            &observation,
            call,
            oas_domain::site_node::PAGE_CHARACTER_LIMIT + 1,
        )?;
        let mut current = self
            .node_current_document(handle, &observation, &values)
            .await?;
        let mut selected = json!({"region_refs":documents.iter().map(|d|d["ref"].clone()).collect::<Vec<_>>(),"reason":"The platform read the complete visible page without an AI region-selection call."});
        let mut collection = collection_summary(
            context,
            &observation,
            &documents,
            &selected,
            page_characters,
            "full_page",
            None,
        );
        let full_input = self.node_answer_input(context, &current, &documents, &collection);
        let fits = debug
            || page_characters > oas_domain::site_node::PAGE_CHARACTER_LIMIT
            || self
                .request_fits(self.model_endpoint()?, "site_answer", &full_input)
                .await?;
        let trigger = selection_reason(page_characters, fits);
        if let Some(reason) = trigger {
            let outline = self
                .site_command(
                    handle,
                    "node_op",
                    json!({"method":"_capture","args":[null,{"values":values}]}),
                )
                .await?;
            if outline["generation"] != observation["generation"]
                || outline["url"] != observation["url"]
                || query_fields_changed(&observation["query_values"], &outline["query_values"])
            {
                return Err(sites::failed("SITE_DOCUMENT_CHANGED"));
            }
            let regions = outline["regions"]
                .as_array()
                .filter(|r| !r.is_empty())
                .ok_or_else(|| sites::failed("SITE_RESULT_UNVERIFIED"))?;
            selected = if debug {
                json!({"region_refs":regions.iter().take(20).map(|r|r["ref"].clone()).collect::<Vec<_>>(),"reason":"Bounded parameter-only diagnostic; no AI call or activation proof."})
            } else {
                self.node_trial_progress(page, json!({"phase":"selecting"}))
                    .await?;
                let endpoint = self.model_endpoint()?;
                self.site_json("site_collect",json!({"query":question,"page_title":page["name"],"fields":answer_fields(page,parameters),"parameters":parameters,"constraints":constraints,
                    "requested_outputs":page["requested_outputs"],"capability_scope":scope,"observation":outline,
                    "selection_trigger":{"reason":reason,"page_characters":page_characters,"character_limit":oas_domain::site_node::PAGE_CHARACTER_LIMIT,
                        "answer_input_token_limit":oas_domain::model::input_token_limit(endpoint,"site_answer"),"tokenizer":endpoint.options["tokenizer"]}}),|v|{
                    v["error"].is_string()||v["region_refs"].as_array().is_some_and(|refs|!refs.is_empty()&&refs.len()<=20&&refs.iter().all(|id|regions.iter().any(|r|r["ref"]==*id)))
                }).await?
            };
            if selected["error"].is_string() {
                let mut error = sites::failed("SITE_RESULT_UNVERIFIED");
                error.details =
                    Box::new(json!({"reason":selected["error"],"selection_trigger":reason}));
                return Err(error);
            }
            captured=self.site_command(handle,"node_op",json!({"method":"_capture_freeze","args":[selected["region_refs"],{"generation":observation["generation"],"max_records":selected["max_records"]}]})).await?;
            documents = captured_documents(
                &captured,
                &observation,
                call,
                oas_domain::site_node::MATERIAL_LIMIT,
            )?;
            current = self
                .node_current_document(handle, &observation, &values)
                .await?;
            collection = collection_summary(
                context,
                &outline,
                &documents,
                &selected,
                page_characters,
                if debug {
                    "diagnostic_regions"
                } else {
                    "ai_regions"
                },
                Some(reason),
            );
        }
        if trigger.is_none() && documents.iter().any(|d| d["truncated"] == true) {
            return Err(oas_domain::site_node::failure("SITE_NODE_LIMIT"));
        }
        self.site_note(json!({"page_id":page["id"],"platform_collection":collection}));
        let answer = if debug {
            Value::Null
        } else {
            let input = if trigger.is_none() {
                full_input
            } else {
                self.node_answer_input(context, &current, &documents, &collection)
            };
            if !self
                .request_fits(self.model_endpoint()?, "site_answer", &input)
                .await?
            {
                let mut error = sites::failed("MODEL_CONTEXT_EXCEEDED");
                error.details =
                    Box::new(json!({"selection_reason":trigger,"collection":collection}));
                return Err(error);
            }
            self.node_trial_progress(page, json!({"phase":"answering"}))
                .await?;
            let value = self
                .site_json("site_answer", input, |v| {
                    answer_valid(v, &documents, constraints, &page["requested_outputs"])
                })
                .await?;
            if value["supported"] != true {
                let mut error = sites::failed("SITE_RESULT_UNVERIFIED");
                error.details = Box::new(
                    json!({"assessment":value,"collection":collection,"documents":documents}),
                );
                return Err(error);
            }
            value
        };
        Ok(NodeCollected {
            result: json!({"title":observation["title"],"url":current["url"],"body":documents.iter().filter_map(|d|d["markdown"].as_str()).collect::<Vec<_>>().join("\n\n"),
                "empty":answer["empty"]==true,"documents":documents,"collection":collection,"answer":answer,
                "validation":{"contract":"valid","business":if debug{"not_assessed"}else{"platform_model"}}}),
            archive: captured["_archive"].clone(),
        })
    }

    async fn node_current_document(
        &self,
        handle: &Value,
        original: &Value,
        values: &Value,
    ) -> Result<Value> {
        let mut current = self
            .site_command(
                handle,
                "node_op",
                json!({"method":"_capture","args":[null,{"values":values,"outline":false}]}),
            )
            .await?;
        if current["generation"] != original["generation"]
            || current["url"] != original["url"]
            || query_fields_changed(&original["query_values"], &current["query_values"])
        {
            return Err(sites::failed("SITE_DOCUMENT_CHANGED"));
        }
        if let Some(controls) = current["query_values"].as_array_mut() {
            for control in controls {
                if original["query_values"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|v| v["written_by_module"] == true && v["selector"] == control["selector"])
                {
                    control["written_by_module"] = json!(true);
                }
            }
        }
        Ok(current)
    }

    fn node_answer_input(
        &self,
        context: NodeCollection<'_>,
        current: &Value,
        documents: &[Value],
        collection: &Value,
    ) -> Value {
        let source:Vec<_>=documents.iter().map(|d|json!({"id":d["id"],"url":d["url"],"title":d["title"],"markdown":d["markdown"],"date_contexts":d["date_contexts"],"truncated":d["truncated"],"total_rows":d["total_rows"],"record_limit":d["record_limit"],"graphics":d["graphics"]})).collect();
        json!({"query":context.question,"page_title":context.page["name"],"fields":answer_fields(context.page,context.parameters),"parameters":context.parameters,"constraints":context.constraints,
            "requested_outputs":context.page["requested_outputs"],"query_context":self.query_context,"reported_query_outcome":context.page["_node_reported_outcome"],"capability_scope":context.scope,"capability_contract":context.page["_node_override"].get("scope").unwrap_or(&context.page["node"]["scope"]),
            "execution":{"input_receipts":input_receipts(context.actions),"candidate_resolutions":candidate_receipts(context.actions),"recorded_action_count":context.actions.len(),"recorded_network_events":context.receipt["network"].as_array().map_or(0,Vec::len),"full_diagnostics_in_request_record":true,"result_url":current["url"],"query_values":current["query_values"]},"collection":collection,"documents":source})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn answer_context_keeps_actual_selected_values_without_unused_choices_or_polling_logs() {
        let page = json!({"fields":[{"key":"country","type":"enum","label":"Country","contract":{"options":[{"value":"a","label":"A"},{"value":"b","label":"B"}]}}]});
        let compact = answer_fields(&page, &json!({"country":"b"}));
        assert_eq!(
            compact[0]["contract"]["options"],
            json!([{"value":"b","label":"B"}])
        );
        let receipts = input_receipts(&[
            json!({"method":"wait","args":[500]}),
            json!({"method":"fill","control":{"selector":"#q"},"actual_value":"old"}),
            json!({"method":"fill","control":{"selector":"#q"},"actual_value":"new"}),
        ]);
        assert_eq!(receipts.as_array().unwrap().len(), 1);
        assert_eq!(receipts[0]["actual_value"], "new");
    }
    #[test]
    fn unrelated_search_widget_initialization_does_not_change_the_executed_query() {
        let before = json!([{"selector":"#query","value":"Tokyo","matches_query":true},{"selector":"#navbar","value":"Beijing","matches_query":false}]);
        let mut after = before.clone();
        after[1]["value"] = json!("Shanghai");
        assert!(!query_fields_changed(&before, &after));
        after[0]["value"] = json!("Osaka");
        assert!(query_fields_changed(&before, &after));
        assert!(query_fields_changed(&before, &json!([])));
        let checked =
            json!([{"selector":"#station","value":"Tokyo","matches_query":true,"checked":true}]);
        let unchecked =
            json!([{"selector":"#station","value":"Tokyo","matches_query":true,"checked":false}]);
        assert!(query_fields_changed(&checked, &unchecked));
        let mut aliased = json!({"query_values":[{"selector":"#query","value":"Native label","matches_query":false},{"selector":"#navbar","value":"default","matches_query":false}]});
        bind_written_controls(
            &mut aliased,
            &[
                json!({"method":"fill","control":{"selector":"#query"},"actual_value":"Original full name","error":null}),
            ],
        );
        assert_eq!(aliased["query_values"][0]["written_by_module"], true);
        let mut changed = aliased["query_values"].clone();
        changed[1]["value"] = json!("new default");
        assert!(!query_fields_changed(&aliased["query_values"], &changed));
        changed[0]["value"] = json!("Other entity");
        assert!(query_fields_changed(&aliased["query_values"], &changed));
    }
    #[test]
    fn candidate_mapping_survives_answer_projection_and_a_failed_reresolution_removes_it() {
        let resolved = json!({"field":"entity","requested":"Full entity name","status":"selected","candidate":{"text":"Native name","selector":"#actual"},"generation":"current"});
        let mut actions =
            vec![json!({"method":"resolveOption","candidate_resolution":resolved,"error":null})];
        let receipts = candidate_receipts(&actions);
        assert_eq!(receipts[0]["requested"], "Full entity name");
        assert_eq!(receipts[0]["candidate"]["text"], "Native name");
        let mut failed = actions.clone();
        failed.push(
            json!({"method":"resolveOption","args":["entity"],"error":"SITE_DOCUMENT_CHANGED"}),
        );
        assert_eq!(candidate_receipts(&failed), json!([]));
        actions.push(json!({"method":"resolveOption","candidate_resolution":{"field":"entity","status":"ambiguous"},"error":null}));
        assert_eq!(candidate_receipts(&actions), json!([]));
    }
    #[test]
    fn assessment_requires_current_citations_and_all_conditions_and_outputs() {
        let docs = vec![json!({"id":"current"})];
        let constraints = json!({"city":"广州"});
        let outputs = json!(["风力", "气温"]);
        let mut valid = json!({"supported":true,"answer":"广州夜间24°C，微风。","citations":["current"],"missing":[],"conditions":[{"field":"city","value":"广州","source_ids":["current"]}],"outputs":[{"name":"风力","source_ids":["current"]},{"name":"气温","source_ids":["current"]}]});
        assert!(answer_valid(&valid, &docs, &constraints, &outputs));
        valid["conditions"][0]["value"] = json!("北京");
        assert!(!answer_valid(&valid, &docs, &constraints, &outputs));
        valid["conditions"][0]["value"] = json!("广州");
        valid["citations"] = json!(["old"]);
        assert!(!answer_valid(&valid, &docs, &constraints, &outputs));
        valid["citations"] = json!(["current"]);
        valid["outputs"].as_array_mut().unwrap().pop();
        assert!(!answer_valid(&valid, &docs, &constraints, &outputs));
        valid["empty"] = json!(true);
        valid["outputs"] = json!([]);
        valid["answer"] = json!("本次广州查询明确没有匹配记录。");
        assert!(answer_valid(&valid, &docs, &constraints, &outputs));
        valid["conditions"][0]["value"] = json!("北京");
        assert!(!answer_valid(&valid, &docs, &constraints, &outputs));
    }
    #[test]
    fn region_selection_is_only_required_above_the_character_limit_or_outside_model_budget() {
        assert_eq!(selection_reason(99_999, true), None);
        assert_eq!(selection_reason(100_000, true), None);
        assert_eq!(selection_reason(100_001, true), Some("character_limit"));
        assert_eq!(selection_reason(1, false), Some("model_context"));
        assert_eq!(selection_reason(100_000, false), Some("model_context"));
        assert_eq!(selection_reason(100_001, false), Some("character_limit"));
    }

    #[test]
    fn answer_fit_uses_configured_tokenizer_complete_request_and_output_reservation() {
        let mut endpoint = crate::tests::snapshot()
            .endpoints
            .iter()
            .find(|e| e.kind == "model")
            .unwrap()
            .clone();
        endpoint.options = json!({"model":"fixture","tokenizer":"cl100k_base","max_input_tokens":262144,"max_output_tokens":512});
        let input = json!({"query":"Tokyo weather","constraints":{"city":"Tokyo"},"requested_outputs":["temperature"],"documents":[{"id":"current","markdown":"Tokyo: 24 degrees"}],"_correction":oas_domain::model::CORRECTION});
        let tokens = oas_domain::model::request(&endpoint, "site_answer", &input)
            .unwrap()
            .1 as u64;
        assert!(tokens > "Tokyo: 24 degrees".chars().count() as u64);
        endpoint.options["max_input_tokens"] = json!(tokens);
        assert!(oas_domain::model::fits_with_correction(&endpoint, "site_answer", &input).unwrap());
        endpoint.options["max_input_tokens"] = json!(tokens - 1);
        assert!(
            !oas_domain::model::fits_with_correction(&endpoint, "site_answer", &input).unwrap()
        );
        endpoint.options["max_input_tokens"] = json!(262144);
        endpoint.options["context_window_tokens"] = json!(tokens + 512 - 1);
        assert!(
            !oas_domain::model::fits_with_correction(&endpoint, "site_answer", &input).unwrap()
        );
        assert_eq!(
            oas_domain::model::input_token_limit(&endpoint, "site_answer"),
            tokens - 1
        );
        endpoint.options["context_window_tokens"] = json!(tokens + 512);
        assert!(oas_domain::model::fits_with_correction(&endpoint, "site_answer", &input).unwrap());
    }
}
