use super::*;
use oas_domain::sites::safe_action;
use std::collections::HashSet;

impl Run<'_> {
    pub(super) async fn site_page_attempt(
        &self,
        page: &Value,
        parameters: &Value,
        constraints: &Value,
        question: &str,
        execution: PageExecution<'_>,
    ) -> Result<Value> {
        let (span, started) = self.begin(
            "site_query",
            json!({"page_id":page["id"],"title":page["name"],"url":page["url"],"parameters":parameters,"constraints":constraints}),
        );
        let call = id();
        if let Some(detail) = self.journal.lock().unwrap().span(&span) {
            detail["diagnostics"]["call_id"] = json!(call);
            detail["diagnostics"]["workflow_execution"] =
                json!(if page["target_url"].is_string() {
                    "direct_read"
                } else if execution.recipe.is_some() {
                    "replay"
                } else {
                    "learning"
                });
        }
        if let Some(endpoint) = self
            .snapshot
            .endpoints
            .iter()
            .find(|e| e.id == oas_domain::BROWSER_READER)
        {
            let mut record = crate::journal::call_record(
                endpoint,
                self.request,
                &self.snapshot.project.id,
                "site_query",
                &json!({"url":page["url"]}),
            );
            record["call_id"] = json!(call);
            record["span_id"] = json!(span);
            record["started_at"] = json!(chrono::Utc::now());
            record["sent"] = json!(false);
            self.journal.lock().unwrap().add_call(record);
        }
        let mut result = self
            .site_run_page_inner(page, parameters, constraints, question, &call, execution)
            .await;
        let mut output =
            json!({"page_id":page["id"],"error":result.as_ref().err().map(|e|&e.code)});
        if let Ok(value) = &result {
            let verified = &value["result"];
            output["verified"] = value["verified"].clone();
            output["empty"] = json!(verified["empty"] == true);
            output["title"] = json!(routing::verified_title(page, verified));
            output["url"] = json!(routing::verified_url(page, verified));
        }
        self.end(
            &span,
            if result.is_ok() { "success" } else { "error" },
            output,
            started,
        );
        if let Some(record) = self.journal.lock().unwrap().call(&call) {
            record["status"] = json!(if result.is_ok() { "success" } else { "error" });
            record["finished_at"] = json!(chrono::Utc::now());
            record["execution_ms"] = json!(started.elapsed().as_millis() as u64);
            if let Err(error) = &result {
                record["error_code"] = json!(error.code);
            }
            if let Ok(value) = &result {
                record["browser_job"] = value["browser_job"].clone();
            }
        }
        if let Ok(value) = &mut result {
            value["call_id"] = json!(call);
        }
        result
    }
    async fn site_run_page_inner(
        &self,
        page: &Value,
        parameters: &Value,
        constraints: &Value,
        question: &str,
        call: &str,
        execution: PageExecution<'_>,
    ) -> Result<Value> {
        let PageExecution {
            wait_close,
            recipe,
            learning_feedback,
            dispatched,
        } = execution;
        let opened = self
            .bounded(self.engine.transport.site(SiteInvocation{background:self.engine.background,dispatched,
                action:"open",input:&json!({"page_id":page["id"],"target_url":page["target_url"],"manual":false}),snapshot:self.snapshot,
                scheduler:&self.engine.scheduler,request:self.request,deadline:self.deadline,cancel:&self.cancel}))
            .await?;
        if let Some(record) = self.journal.lock().unwrap().call(call) {
            record["sent"] = json!(true);
            record["browser_job"] = opened["handle"]["diagnostics"].clone();
        }
        let handle = opened["handle"].clone();
        self.site_register_access(&handle);
        let mut guard = BrowserGuard::new(self, handle.clone());
        let mut observation = opened["observation"].clone();
        self.site_check_identity(&handle).await?;
        let mut submission = None;
        let mut actions = Vec::new();
        let mut repeated = HashSet::new();
        let mut verification_feedback = Value::Null;
        let mut verification_retries = 0;
        let mut action_retries = 0;
        let mut expanded_observation = false;
        let read = page["query_mode"] == "read";
        let direct = read
            && page["target_url"].is_string()
            && constraints.as_object().is_some_and(|c| c.is_empty());
        let mut learner = Some(oas_domain::site_flow::Learner::default());
        let mut cursor = 0;
        'turns: for _ in 0..32 {
            if self.cancel.is_cancelled() {
                return Err(Error::cancelled());
            }
            if observation["human_challenge"].is_string() {
                return Err(oas_domain::site_flow::human_required());
            }
            if observation["auth_wall"] == true {
                let _ = self
                    .site_command(&handle, "close", json!({"save":false,"expired":true}))
                    .await;
                return Err(sites::authentication());
            }
            self.site_check_identity(&handle).await?;
            let actual = url::Url::parse(observation["url"].as_str().unwrap_or(""))
                .map_err(|_| Error::invalid("url"))?;
            let original = url::Url::parse(page["url"].as_str().unwrap_or(""))
                .map_err(|_| Error::invalid("url"))?;
            if actual.origin() != original.origin()
                && !page["allowed_origins"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|o| o.as_str() == Some(&actual.origin().ascii_serialization()))
            {
                return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
            }
            let step = if direct {
                let node = observation["results"]
                    .as_array()
                    .and_then(|r| r.first())
                    .ok_or_else(|| sites::failed("SITE_RESULT_UNVERIFIED"))?;
                json!({"action":{"action":"finish"},"facts":[],"content_refs":[node["ref"]],"empty":false,"empty_ref":null})
            } else if let Some(recipe) = recipe {
                oas_domain::site_flow::decision(
                    recipe,
                    &mut cursor,
                    &observation,
                    parameters,
                    constraints,
                )?
            } else {
                let written = learner
                    .as_ref()
                    .map(|l| l.written_parameters())
                    .unwrap_or(json!([]));
                let required_writes = if read {
                    Vec::new()
                } else {
                    oas_domain::site_flow::default_writes(
                        &Value::Null,
                        &observation,
                        parameters,
                        &written,
                    )
                };
                self.site_json("site_step",json!({"query":question,"page_title":page["name"],"parameters":parameters,
                "constraints":constraints,"mode":if read {"read"}else{"query"},"learning_writes":if read {Value::Null}else{written.clone()},"required_parameter_writes":required_writes,"requested_outputs":page["requested_outputs"],"observation":observation,"observation_window":if expanded_observation{"full"}else{"focused"},"submission_id":submission,"history":actions,"verification_feedback":verification_feedback,"learning_feedback":learning_feedback,"verified_example":page["method"]}),
                |value| step_valid(value, parameters, constraints, &observation)&&
                    (read||!oas_domain::site_flow::is_submission(value)||oas_domain::site_flow::default_writes(value,&observation,parameters,&written).is_empty())&&
                    (value["action"]["action"]!="finish"||read||submission.is_some())).await?
            };
            if step["error"].is_string() {
                return Err(sites::failed("SITE_QUERY_UNSUPPORTED"));
            }
            for action in &steps(&step)? {
                if read
                    && (["fill", "select", "submit"]
                        .contains(&action["action"].as_str().unwrap_or(""))
                        || action["purpose"] == "submit")
                {
                    return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
                }
                let document = observation["document_id"].clone();
                if !reference_valid(action, &observation) {
                    break;
                }
                if action["action"] == "credential" {
                    return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
                }
                if action["action"] == "finish" {
                    if !facts_cover(&step, parameters, constraints) || !read && submission.is_none()
                    {
                        return Err(sites::failed("SITE_RESULT_UNVERIFIED"));
                    }
                    let aliases = self
                        .site_io(
                            "geo_aliases",
                            &json!({"values":constraints,"country":page["country"]}),
                        )
                        .await?;
                    let facts = step["facts"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|f| {
                            f["field"]
                                .as_str()
                                .is_some_and(|key| constraints.get(key).is_some())
                        })
                        .cloned()
                        .collect::<Vec<_>>();
                    let verified=self.site_command(&handle,"verify",json!({"facts":facts,"aliases":aliases["aliases"],"geo_version":aliases["version"],"content_refs":step["content_refs"],
                    "empty":step["empty"],"empty_ref":step["empty_ref"],"submission_id":submission,"read":read,
                    "full_read":read && page["target_url"].is_string()})).await;
                    let mut value = match verified {
                        Ok(value) => value,
                        Err(error)
                            if verification_retries == 0
                                && ["SITE_STALE_RESULT", "SITE_RESULT_UNVERIFIED"]
                                    .contains(&error.code.as_str()) =>
                        {
                            verification_retries += 1;
                            verification_feedback =
                                json!({"code":error.code,"constraints":constraints});
                            observation = self.site_command(&handle, "observe", json!({})).await?;
                            continue 'turns;
                        }
                        Err(error) => return Err(error),
                    };
                    if value["verified"] != true {
                        if verification_retries == 0 {
                            verification_retries += 1;
                            verification_feedback = json!({"code":"SITE_CONDITION_MISMATCH","mismatches":value["mismatches"],"constraints":constraints});
                            observation = self.site_command(&handle, "observe", json!({})).await?;
                            continue 'turns;
                        }
                        let mut error = sites::failed("SITE_CONDITION_MISMATCH");
                        error.details = Box::new(
                            json!({"mismatches":value["mismatches"],"submission":value["submission"]}),
                        );
                        return Err(error);
                    }
                    if value["body"].as_str().is_none_or(|s| s.trim().is_empty()) {
                        return Err(sites::failed("SITE_RESULT_UNVERIFIED"));
                    }
                    // Only the journal owns the private Firefox archive. No copy travels
                    // through the task result, evidence, model feedback or business response.
                    let archive = value.as_object_mut().and_then(|v| v.remove("_archive"));
                    self.site_check_identity(&handle).await?;
                    if wait_close {
                        self.site_command(
                            &handle,
                            "close",
                            json!({"save":handle["account_id"].is_string()}),
                        )
                        .await?;
                        guard.handle = None;
                    } else {
                        guard.cleanup(Some(handle["account_id"].is_string()));
                    }
                    let candidate = if recipe.is_none() && !direct {
                        Some(
                            learner
                                .take()
                                .ok_or_else(oas_domain::site_flow::failed)?
                                .finish(
                                    &step,
                                    &observation,
                                    page,
                                    parameters,
                                    constraints,
                                    self.workflow_question.as_deref().unwrap_or(question),
                                )?,
                        )
                    } else {
                        None
                    };
                    if recipe.is_some() || direct {
                        self.site_material(call, page, &value, archive.unwrap_or(Value::Null));
                    }
                    return Ok(
                        json!({"page_id":page["id"],"page_version":page["version"],"parameters":parameters,"constraints":constraints,
                    "result":value,"actions":actions,"verification_retries":verification_retries,"verified":true,"browser_job":handle["diagnostics"],"_flow_recipe":candidate,"flow_replay":recipe.is_some()}),
                    );
                }
                let values = observation["controls"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|c| json!([c["ref"], c["value"], c["expanded"]]))
                    .collect::<Vec<_>>();
                let signature = json!([document, values, action]).to_string();
                if action["action"] != "read" && repeated.contains(&signature) {
                    return Err(sites::failed("SITE_ACTION_LOOP"));
                }
                let starts = starts_submission(action, &observation, read);
                let navigation = if action["action"] == "click"
                    && matches!(action["purpose"].as_str(), Some("submit" | "choose"))
                {
                    observation["controls"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .find(|c| c["ref"] == action["ref"])
                        .and_then(|c| c["navigation_href"].as_str())
                        .map(|url| json!({"action":"navigate","url":url,"ref":action["ref"]}))
                } else {
                    None
                };
                let dispatched = navigation.as_ref().unwrap_or(action);
                if dispatched["action"] == "navigate" {
                    let target = url::Url::parse(dispatched["url"].as_str().unwrap_or(""))
                        .map_err(|_| Error::invalid("url"))?;
                    let base = url::Url::parse(page["url"].as_str().unwrap_or(""))
                        .map_err(|_| Error::invalid("url"))?;
                    if target.origin() != base.origin()
                        && !page["allowed_origins"].as_array().is_some_and(|v| {
                            v.iter()
                                .any(|o| o.as_str() == Some(&target.origin().ascii_serialization()))
                        })
                    {
                        return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
                    }
                }
                // mark runs the same native preflight as act. Recover either
                // rejection without discarding already filled controls.
                let acted = async {
                    if starts {
                        let marker = id();
                        self.site_command(&handle, "mark", json!({"id":marker,"parameters":parameters,"constraints":constraints,"parameter_refs":step["parameter_refs"],"trigger_ref":action["ref"],"trigger_action":action,"target_url":action["url"]})).await?;
                        submission = Some(marker);
                    }
                    self.site_command(
                        &handle,
                        "act",
                        json!({"document_id":document,"action":dispatched}),
                    )
                    .await
                }.await;
                if let Err(error) = acted {
                    if recipe.is_none()
                        && !direct
                        && action_retries < 2
                        && [
                            "SITE_DOCUMENT_CHANGED",
                            "SITE_ACTION_FORBIDDEN",
                            "SITE_ACTION_INVALID",
                        ]
                        .contains(&error.code.as_str())
                    {
                        action_retries += 1;
                        if starts {
                            submission = None;
                        }
                        observation = self.site_command(&handle, "observe", json!({})).await?;
                        let allowed = observation["controls"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .find(|c| c["ref"] == action["ref"])
                            .map(|c| c["allowed_actions"].clone());
                        verification_feedback = json!({"code":error.code,"failed_action":action,"allowed_actions":allowed,"retry_same_document":observation["document_id"]==document,"document_changed":observation["document_id"]!=document});
                        actions.push(json!({"action":action["action"],"ref":action["ref"],"error":error.code,"accepted":false}));
                        self.site_note(json!({"page_id":page["id"],"action_correction":action_retries,"code":error.code,"document_id":observation["document_id"]}));
                        continue 'turns;
                    }
                    return Err(error);
                }
                if action["action"] != "read" {
                    repeated.insert(signature);
                }
                if matches!(action["action"].as_str(), Some("read" | "scroll")) {
                    expanded_observation = true;
                }
                if recipe.is_none() {
                    learner
                        .as_mut()
                        .ok_or_else(oas_domain::site_flow::failed)?
                        .record(action, &step, &observation, parameters)?;
                }
                let mut recorded = action.clone();
                if navigation.is_some() {
                    recorded["navigation_url"] = dispatched["url"].clone();
                }
                recorded["label"] = observation["controls"]
                    .as_array()
                    .and_then(|nodes| nodes.iter().find(|n| n["ref"] == action["ref"]))
                    .map(|n| n["label"].clone())
                    .unwrap_or(Value::Null);
                actions.push(recorded);
                observation = self.site_command(&handle, "observe", json!({})).await?;
            }
        }
        Err(sites::failed(
            if observation["query_pending"] == true
                && observation["query_response_received"] == true
            {
                "SITE_STALE_RESULT"
            } else {
                "SITE_ACTION_LIMIT"
            },
        ))
    }
}
fn starts_submission(action: &Value, observation: &Value, read: bool) -> bool {
    action["action"] == "submit"
        || action["action"] == "click" && action["purpose"] == "submit"
        || !read && action["action"] == "navigate"
        || !read && action["action"] == "click" && result_link(action, observation)
}
fn result_link(action: &Value, observation: &Value) -> bool {
    let Some(base) = observation["url"]
        .as_str()
        .and_then(|s| url::Url::parse(s).ok())
    else {
        return false;
    };
    observation["controls"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|c| c["ref"] == action["ref"])
        .and_then(|c| c["href"].as_str())
        .and_then(|href| base.join(href).ok())
        .is_some_and(|mut target| {
            if !["http", "https"].contains(&target.scheme()) {
                return false;
            }
            let mut base = base.clone();
            base.set_fragment(None);
            target.set_fragment(None);
            target != base
        })
}
fn step_valid(value: &Value, parameters: &Value, constraints: &Value, observation: &Value) -> bool {
    value["error"].is_string()
        || parameter_references_valid(value, parameters, observation)
            && steps(value).is_ok_and(|actions| {
                actions.iter().all(|action| {
                    reference_valid(action, observation)
                        && selection_resolved(action, observation)
                        && planned_value_valid(action, value, parameters, observation)
                        && (action["action"] != "finish"
                            || facts_cover(value, parameters, constraints)
                                && proof_references(value, observation)
                                && value["empty"].is_boolean())
                })
            })
}
fn planned_value_valid(
    action: &Value,
    step: &Value,
    parameters: &Value,
    observation: &Value,
) -> bool {
    if !["fill", "select"].contains(&action["action"].as_str().unwrap_or("")) {
        return true;
    }
    oas_domain::site_flow::value_source(action, step, observation, parameters).is_ok_and(|source| {
        source["parameter"]
            .as_str()
            .and_then(|key| parameters.get(key))
            .is_some_and(|value| value == &action["value"])
    })
}
fn parameter_references_valid(value: &Value, parameters: &Value, observation: &Value) -> bool {
    if value["parameter_refs"].is_null() {
        return true;
    }
    value["parameter_refs"].as_object().is_some_and(|refs| {
        refs.iter().all(|(key, reference)| {
            parameters.get(key).is_some()
                && observation["controls"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|c| {
                        c["ref"] == *reference
                            && sites::is_parameter_control(c)
                            && oas_domain::site_flow::locator(observation, reference).is_ok()
                    })
        })
    })
}
fn selection_resolved(action: &Value, observation: &Value) -> bool {
    let candidates = observation["controls"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["candidate_for"].is_string())
        .collect::<Vec<_>>();
    if ["fill", "select"].contains(&action["action"].as_str().unwrap_or("")) {
        return candidates
            .iter()
            .all(|c| c["candidate_for"] == action["ref"]);
    }
    candidates.is_empty()
        || action["action"] != "click"
        || action["purpose"] != "submit"
        || candidates.iter().any(|c| c["ref"] == action["ref"])
}
fn proof_references(value: &Value, observation: &Value) -> bool {
    let current = |reference: &Value| {
        reference.as_str().is_some_and(|reference| {
            observation["results"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|r| r["ref"] == reference)
        })
    };
    value["facts"]
        .as_array()
        .is_some_and(|facts| facts.iter().all(|fact| current(&fact["ref"])))
        && value["content_refs"]
            .as_array()
            .is_some_and(|refs| !refs.is_empty() && refs.iter().all(current))
        && (value["empty"] != true || current(&value["empty_ref"]))
}
fn reference_valid(action: &Value, observation: &Value) -> bool {
    action["ref"].as_str().is_none_or(|reference| {
        observation["controls"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|c| c["ref"] == reference)
            || ["read", "scroll"].contains(&action["action"].as_str().unwrap_or(""))
                && observation["results"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|r| r["ref"] == reference)
    })
}
fn steps(value: &Value) -> Result<Vec<Value>> {
    let actions = if let Some(actions) = value["actions"].as_array() {
        if actions.is_empty()
            || actions.len() > 8
            || actions
                .iter()
                .any(|a| !["fill", "select"].contains(&a["action"].as_str().unwrap_or("")))
        {
            return Err(sites::failed("SITE_ACTION_INVALID"));
        }
        actions.clone()
    } else {
        vec![value["action"].clone()]
    };
    for action in &actions {
        safe_action(action)?;
    }
    Ok(actions)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn results_can_anchor_reading_and_scrolling_but_not_filling() {
        let observation = json!({"results":[{"ref":"doc:1"}]});
        assert!(reference_valid(
            &json!({"action":"scroll","ref":"doc:1"}),
            &observation
        ));
        assert!(reference_valid(
            &json!({"action":"read","ref":"doc:1"}),
            &observation
        ));
        assert!(!reference_valid(
            &json!({"action":"fill","ref":"doc:1"}),
            &observation
        ));
        assert!(!reference_valid(
            &json!({"action":"scroll","ref":"old:1"}),
            &observation
        ));
    }

    #[test]
    fn result_link_navigation_is_a_submission_regardless_of_click_purpose() {
        let mut observation = json!({"url":"https://example.org/search", "controls":[
            {"ref":"doc:1","href":"https://example.org/result/city"}
        ]});
        let action = json!({"action":"click","ref":"doc:1","purpose":"choose"});
        assert!(starts_submission(&action, &observation, false));
        for href in [
            "javascript:void(0)",
            "#filters",
            "https://example.org/search#top",
        ] {
            observation["controls"][0]["href"] = json!(href);
            assert!(!starts_submission(&action, &observation, false));
        }
        observation["controls"][0]["href"] = json!("/result/city");
        assert!(starts_submission(&action, &observation, false));
    }

    #[test]
    fn finish_requires_all_proof_references_to_be_current_results() {
        let observation = json!({"document_id":"doc","controls":[{"ref":"doc:1"}],
            "results":[{"ref":"doc:2","text":"City"},{"ref":"doc:3","text":"No results"}]});
        let mut finish = json!({"action":{"action":"finish"},"facts":[{"field":"city","value":"City","ref":"doc:2"}],
            "content_refs":["doc:2"],"empty":false});
        let valid = |v: &Value| {
            step_valid(
                v,
                &json!({"q":"City"}),
                &json!({"city":"City"}),
                &observation,
            )
        };
        assert!(valid(&finish));
        finish["facts"][0].as_object_mut().unwrap().remove("ref");
        assert!(
            !valid(&finish),
            "missing fact reference must request JSON correction"
        );
        for bad in ["old-doc:2", "doc:1"] {
            finish["facts"][0]["ref"] = json!(bad);
            assert!(!valid(&finish));
        }
        finish["facts"][0]["ref"] = json!("doc:2");
        finish["content_refs"] = json!(["doc:1"]);
        assert!(!valid(&finish));
        finish["content_refs"] = json!(["doc:2"]);
        finish["empty"] = json!(true);
        assert!(
            !valid(&finish),
            "empty results also require a current result reference"
        );
        finish["empty_ref"] = json!("doc:3");
        assert!(valid(&finish));
    }

    #[test]
    fn open_exact_candidates_must_be_resolved_before_moving_to_another_field() {
        let observation = json!({"controls":[{"ref":"doc:1","tag":"input","locator":{"path":"input:first-child","tag":"input"}},
            {"ref":"doc:2","candidate_for":"doc:1","label":"Matching station"},
            {"ref":"doc:3","tag":"input"},{"ref":"doc:4","tag":"button"}]});
        let valid = |action: Value| {
            step_valid(
                &json!({"action":action}),
                &json!({"city":"Corrected station","next":"Next station"}),
                &json!({}),
                &observation,
            )
        };
        assert!(!valid(
            json!({"action":"fill","ref":"doc:3","value":"Next station"})
        ));
        assert!(!valid(
            json!({"action":"click","ref":"doc:4","purpose":"submit"})
        ));
        assert!(valid(
            json!({"action":"click","ref":"doc:2","purpose":"choose"})
        ));
        assert!(valid(json!({"action":"submit","ref":"doc:1"})));
        assert!(valid(
            json!({"action":"fill","ref":"doc:1","value":"Corrected station"})
        ));
    }

    #[test]
    fn parameter_bindings_and_values_are_checked_before_a_write() {
        let observation = json!({"controls":[{"ref":"doc:1","tag":"input","name":"st","locator":{"path":"input","tag":"input"}},{"ref":"doc:2","tag":"input","name":"other","locator":{"path":"input:nth-of-type(2)","tag":"input"}},{"ref":"doc:command","tag":"input","type":"submit","locator":{"path":"input[type=submit]","tag":"input"}}]});
        let parameters = json!({"search_term":"gdp"});
        let proposed = |reference: Value, value: Value| json!({"action":{"action":"fill","ref":"doc:1","value":value},"parameter_refs":{"search_term":reference}});
        assert!(step_valid(
            &proposed(json!("doc:1"), json!("gdp")),
            &parameters,
            &json!({}),
            &observation
        ));
        for reference in [
            json!("gdp"),
            json!("old:1"),
            json!("doc:row"),
            json!("doc:2"),
            json!("doc:command"),
        ] {
            assert!(!step_valid(
                &proposed(reference, json!("gdp")),
                &parameters,
                &json!({}),
                &observation
            ));
        }
        assert!(!step_valid(
            &proposed(json!("doc:1"), json!("GDP")),
            &parameters,
            &json!({}),
            &observation
        ));
        let mut unknown = proposed(json!("doc:1"), json!("gdp"));
        unknown["parameter_refs"] = json!({"unknown":"doc:1"});
        assert!(!step_valid(&unknown, &parameters, &json!({}), &observation));
        let mut extra = proposed(json!("doc:1"), json!("gdp"));
        extra["parameter_refs"]["date"] = json!("doc:2");
        let mut no_other_locator = observation.clone();
        no_other_locator["controls"][1]
            .as_object_mut()
            .unwrap()
            .remove("locator");
        assert!(!step_valid(
            &extra,
            &json!({"search_term":"gdp","date":"2026-12-03"}),
            &json!({}),
            &no_other_locator
        ));
        extra["action"] = json!({"action":"click","ref":"doc:command","purpose":"submit"});
        assert!(!step_valid(
            &extra,
            &json!({"search_term":"gdp","date":"2026-12-03"}),
            &json!({}),
            &no_other_locator
        ));
        let mut missing = observation;
        missing["controls"][0]
            .as_object_mut()
            .unwrap()
            .remove("locator");
        assert!(!step_valid(
            &proposed(json!("doc:1"), json!("gdp")),
            &parameters,
            &json!({}),
            &missing
        ));
    }
}
