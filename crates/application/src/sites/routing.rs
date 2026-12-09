use super::*;
use crate::calls::CallOutput;
use futures::{StreamExt, stream};
use oas_domain::{Command, Hit, article::Article, cache::Coverage};
use std::collections::HashSet;

pub(crate) struct SiteResults {
    pub hits: Vec<Hit>,
    pub partial: bool,
}
type Query = (Value, Value, Value);
fn query_mode(query: &Value) -> Option<&str> {
    query.get("mode").map_or(Some("query"), Value::as_str)
}
fn plan_parameters(page: &Value, query: &Value) -> Result<Value> {
    match query_mode(query) {
        Some("read")
            if query["parameters"]
                .as_object()
                .is_some_and(|p| p.is_empty()) =>
        {
            Ok(json!({}))
        }
        Some("read") => Err(Error::invalid("parameters")),
        Some("query") => Ok(json!(sites::parameters(page, &query["parameters"])?)),
        _ => Err(Error::invalid("mode")),
    }
}
pub(super) fn query_constraints(page: &Value, query: &Value) -> Result<Value> {
    let mut values = query["constraints"]
        .as_object()
        .cloned()
        .ok_or_else(|| Error::invalid("constraints"))?;
    if let Some(inherited) = page["target_constraints"].as_object() {
        values.extend(inherited.clone());
    }
    if page["capabilities"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|offer| {
            offer["id"] == query["capability_id"] && offer["validation"] == "platform_collection"
        })
    {
        let native_inputs = plan_parameters(page, query)?;
        for (field, value) in native_inputs.as_object().into_iter().flatten() {
            if let Some(condition) = values.get(field).filter(|condition| *condition != value) {
                let definition = page["fields"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|f| f["key"] == *field);
                if definition.is_none_or(|f| {
                    f["contract"].is_null()
                        || oas_domain::site_fields::known_conflict(
                            f,
                            condition,
                            value,
                            &native_inputs,
                        )
                }) {
                    return Err(Error::invalid(field));
                }
                // Keep the semantic target. Native input is recorded separately
                // and cannot replace the original result condition.
            }
            values.entry(field.clone()).or_insert_with(|| value.clone());
        }
    }
    if let Some(day) = page["reference_date"].as_str() {
        let date_fields: Vec<_> = page["fields"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|field| field["type"] == "date")
            .filter_map(|f| f["key"].as_str())
            .collect();
        // Keep departure and return dates distinct. Multi-day requests are
        // already split and checked by the planner.
        let planned_days: Vec<_> = values
            .keys()
            .map(String::as_str)
            .filter(|k| day_key(k))
            .collect();
        let offer = page["capabilities"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|cap| cap["id"].is_string() && cap["id"] == query["capability_id"]);
        let offered_days: Vec<_> = offer
            .into_iter()
            .flat_map(|cap| cap["checks"].as_array().into_iter().flatten())
            .filter_map(Value::as_str)
            .filter(|k| day_key(k))
            .collect();
        let field = if let [key] = planned_days.as_slice() {
            Some(*key)
        } else if planned_days.len() > 1 {
            None
        } else if query_mode(query) == Some("read") {
            match offered_days.as_slice() {
                [] => Some("date"),
                [key] => Some(*key),
                _ => return Err(Error::invalid("constraints")),
            }
        } else if let [field] = date_fields.as_slice() {
            Some(*field)
        } else if page["node"].is_object() || page["_node_override"].is_object() {
            Some("date")
        } else {
            None
        };
        if let Some(field) = field {
            if values.get(field).is_some_and(|v| v != day)
                || query["parameters"].get(field).is_some_and(|v| v != day)
            {
                return Err(Error::invalid(field));
            }
            let field = field.to_owned();
            values.insert(field, json!(day));
        }
    }
    Ok(Value::Object(values))
}
fn day_key(key: &str) -> bool {
    key == "date" || key.ends_with("_date") || key.ends_with("Date") || key.contains("日期")
}

/// Country-specific candidates already satisfy the country chosen by the
/// local place resolver. The verifier must still prove every user condition.
fn planning_target(target: &Value, pages: &[Value]) -> Value {
    let mut target = target.clone();
    let country = target["country"].clone();
    if target["location_kind"] == "place"
        && target["country_explicit"] == false
        && target["country_basis"] == "local_data"
        && target["location_resolution"]["state"] == "resolved"
        && country.as_str().is_some_and(|c| !c.is_empty())
        && target["location_resolution"]["country"] == country
        && target["constraints"]["country"] == country
        && !pages.is_empty()
        && pages.iter().all(|page| page["country"] == country)
    {
        target["constraints"]
            .as_object_mut()
            .unwrap()
            .remove("country");
        target["routing_country"] = country;
    }
    target
}
fn validate_group(page: &Value, query: &Value) -> Result<()> {
    let parameters = plan_parameters(page, query)?;
    let constraints = query_constraints(page, query)?;
    if let Some(outputs) = query.get("requested_outputs").filter(|v| !v.is_null())
        && !outputs.as_array().is_some_and(|items| {
            items.len() <= 64
                && items.iter().all(|v| {
                    v.as_str()
                        .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 128)
                })
        })
    {
        return Err(Error::invalid("requested_outputs"));
    }
    if !sites::constraints(&constraints)
        || (query_mode(query) == Some("read")
            || parameters.as_object().is_some_and(|p| !p.is_empty()))
            && constraints.as_object().is_some_and(|c| c.is_empty())
    {
        return Err(Error::invalid("constraints"));
    }
    let offers = page["capabilities"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if let Some(id) = query["capability_id"].as_str() {
        let mode = json!(query_mode(query));
        if !offers.iter().any(|cap| {
            cap["id"] == id && oas_domain::site_flow::accepts(cap, &mode, &parameters, &constraints)
        }) {
            return Err(Error::invalid("capability_id"));
        }
    } else if !offers.is_empty() && page["allow_learning"] == false {
        return Err(Error::invalid("capability_id"));
    }
    Ok(())
}
fn group_identity(page_id: &Value, query: &Value) -> Value {
    let mut identity = json!({"page_id":page_id,"mode":query_mode(query),"parameters":query["parameters"],"constraints":query["constraints"],"requested_outputs":query["requested_outputs"],"capability_id":query["capability_id"]});
    identity.sort_all_objects();
    identity
}
pub(super) fn valid_groups(pages: &[Value], rejected: &Value) -> Vec<Value> {
    let mut retained = Vec::new();
    for plan in rejected["pages"].as_array().into_iter().flatten() {
        let Some(page) = pages.iter().find(|page| page["id"] == plan["page_id"]) else {
            continue;
        };
        if plan["applicable"] != true {
            continue;
        }
        for query in plan["queries"].as_array().into_iter().flatten() {
            if validate_group(page, query).is_ok() {
                retained.push(group_identity(&page["id"], query));
            }
        }
    }
    retained
}
pub(super) fn preserves_groups(output: &Value, retained: &Value) -> bool {
    let Some(groups) = retained.as_array().filter(|groups| !groups.is_empty()) else {
        return true;
    };
    let current = output["pages"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|page| {
            page["queries"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|q| group_identity(&page["page_id"], q))
        })
        .collect::<Vec<_>>();
    groups.iter().all(|group| {
        current.iter().any(|candidate| {
            [
                "page_id",
                "mode",
                "parameters",
                "constraints",
                "capability_id",
            ]
            .iter()
            .all(|key| candidate[*key] == group[*key])
                && group["requested_outputs"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .all(|item| {
                        candidate["requested_outputs"]
                            .as_array()
                            .is_some_and(|outputs| outputs.contains(item))
                    })
        })
    })
}
pub(super) fn validate_plan(pages: &[Value], value: &Value) -> Result<()> {
    let plans = value["pages"]
        .as_array()
        .ok_or_else(|| Error::invalid("pages"))?;
    if plans.len() != pages.len() {
        return Err(Error::invalid("pages"));
    }
    let mut seen = HashSet::new();
    for plan in plans {
        let page = pages
            .iter()
            .find(|p| p["id"] == plan["page_id"])
            .ok_or_else(|| Error::invalid("page_id"))?;
        if !seen.insert(plan["page_id"].as_str()) {
            return Err(Error::invalid("page_id"));
        }
        let applicable = plan["applicable"]
            .as_bool()
            .ok_or_else(|| Error::invalid("applicable"))?;
        let queries = plan["queries"]
            .as_array()
            .ok_or_else(|| Error::invalid("queries"))?;
        if queries.len() > 64 || applicable == queries.is_empty() {
            return Err(Error::invalid("queries"));
        }
        if !applicable && plan["reason"].as_str().is_none_or(|s| s.trim().is_empty()) {
            return Err(Error::invalid("reason"));
        }
        for (index, query) in queries.iter().enumerate() {
            if let Err(mut error) = validate_group(page, query) {
                error.details["page_id"] = page["id"].clone();
                error.details["query_index"] = json!(index);
                return Err(error);
            }
        }
    }
    Ok(())
}
impl Run<'_> {
    pub(super) async fn site_plan(
        &self,
        pages: &[Value],
        question: &str,
        target: &Value,
    ) -> Result<Vec<Query>> {
        let target = planning_target(target, pages);
        let day = target["reference_date"]
            .as_str()
            .map(str::to_owned)
            .or_else(|| oas_domain::site_flow::reference_date(question, &self.query_context));
        let allow_learning = matches!(
            self.snapshot.site_execution,
            oas_domain::SiteExecution::Administration { .. }
        );
        let pages: Vec<_> = pages
            .iter()
            .cloned()
            .filter_map(|mut page| {
                page["reference_date"] = json!(day);
                page["request_date"] =
                    json!(oas_domain::site_fields::request_date(&self.query_context));
                page["target_constraints"] = target["constraints"].clone();
                if day.is_some()
                    && let Some(offers) = page["capabilities"]
                        .as_array_mut()
                        .filter(|o| !o.is_empty())
                {
                    offers.retain(|offer| {
                        offer["mode"] != "read"
                            || offer["checks"].as_array().is_some_and(|keys| {
                                keys.iter().filter_map(Value::as_str).any(day_key)
                            })
                    });
                    if offers.is_empty() && !allow_learning {
                        return None;
                    }
                }
                page["allow_learning"] = json!(
                    allow_learning
                        && !page["node"].is_object()
                        && !page["_node_override"].is_object()
                        && (page["_flow_force"] == true
                            || page["capabilities"]
                                .as_array()
                                .is_none_or(|offers| offers.is_empty()))
                );
                Some(page)
            })
            .collect();
        let mut tasks = Vec::new();
        let mut start = 0;
        while start < pages.len() {
            let mut end = (start + 16).min(pages.len());
            // Query modules have one host-bound entrypoint and page-specific
            // input types. Keep their model plan page-local for both callers.
            if let Some(offset) = pages[start..end].iter().position(|p| {
                p["capabilities"].as_array().is_some_and(|ops| {
                    ops.iter()
                        .any(|op| op["validation"] == "platform_collection")
                })
            }) {
                end = if offset == 0 {
                    start + 1
                } else {
                    start + offset
                };
            }
            let input = loop {
                let descriptors=pages[start..end].iter().map(|p|json!({"id":p["id"],"name":p["name"],"url":p["url"],"fields":p["fields"],"country":p["country"],"capabilities":p["capabilities"],"reference_date":day,"request_date":p["request_date"],"target_constraints":target["constraints"],"allow_learning":p["allow_learning"]})).collect::<Vec<_>>();
                let input = json!({"query":question,"target":target,"pages":descriptors,"reference_date":day,"allow_learning":pages[start..end].iter().any(|p|p["allow_learning"]==true)});
                if self
                    .request_fits(self.model_endpoint()?, "site_plan", &input)
                    .await?
                {
                    break input;
                }
                if end == start + 1 {
                    return Err(sites::failed("MODEL_CONTEXT_EXCEEDED"));
                }
                end -= 1;
            };
            let batch = &pages[start..end];
            let result = self
                .site_json("site_plan", input, |value| {
                    validate_plan(batch, value).is_ok()
                })
                .await?;
            for planned in result["pages"].as_array().unwrap() {
                let page = batch
                    .iter()
                    .find(|p| p["id"] == planned["page_id"])
                    .unwrap();
                self.site_note(
                    json!({"page_id":page["id"],"title":page["name"],"decision":planned}),
                );
                if planned["applicable"] == false
                    && pages.len() == 1
                    && matches!(
                        self.snapshot.site_execution,
                        oas_domain::SiteExecution::Administration { .. }
                    )
                    && (page["node"].is_object() || page["_node_override"].is_object())
                {
                    let mut error = sites::failed("SITE_QUERY_UNSUPPORTED");
                    error.details = Box::new(json!({"reason":planned["reason"],"query":question}));
                    return Err(error);
                }
                for query in planned["queries"].as_array().unwrap() {
                    let parameters = plan_parameters(page, query)?;
                    let constraints = query_constraints(page, query)?;
                    let mut source = page.clone();
                    if let Some(id) = query["capability_id"].as_str() {
                        source["capability_id"] = json!(id);
                    } else if allow_learning
                        && page["capabilities"]
                            .as_array()
                            .is_some_and(|offers| !offers.is_empty())
                    {
                        source["_flow_force"] = json!(true);
                    }
                    source["query_mode"] = json!(query_mode(query));
                    source["requested_outputs"] =
                        json!(oas_domain::site_flow::outputs(&query["requested_outputs"]));
                    tasks.push((source, parameters, constraints));
                }
            }
            start = end;
        }
        Ok(tasks)
    }
    pub(super) fn site_note(&self, note: Value) {
        let mut journal = self.journal.lock().unwrap();
        if !journal.evidence["sites"].is_array() {
            journal.evidence["sites"] = json!([]);
        }
        journal.evidence["sites"].as_array_mut().unwrap().push(note);
    }
    pub(crate) async fn site_search(&mut self, command: &Command) -> Result<Option<SiteResults>> {
        if self.engine.background {
            return Ok(None);
        }
        let catalog = self.site_io("catalog", &json!({})).await?;
        let pages = catalog["pages"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|p| p["enabled"] == true)
            .collect::<Vec<_>>();
        if pages.is_empty() {
            return Ok(None);
        }
        if pages.iter().any(|p| p["protected"] == true) {
            self.cache_blocked
                .store(true, std::sync::atomic::Ordering::SeqCst);
        }
        if self.snapshot.project.model_endpoint_id.is_none() {
            if pages.iter().all(|page| {
                page["node"]["builtin"] == true
                    && page["protected"] != true
                    && page["account_id"].is_null()
            }) {
                self.site_note(json!({"builtin_nodes":"generation_model_not_configured"}));
                return Ok(None);
            }
            self.site_note(json!({"classification_error":"MODEL_NOT_CONFIGURED"}));
            return Err(Error::new(
                "MODEL_NOT_CONFIGURED",
                409,
                "请先为项目配置生成模型。",
                "Configure a generation model for this project first.",
            ));
        }
        let question = command.query.as_deref().unwrap_or("");
        let address = self
            .site_io("geo", &json!({"address":command.region}))
            .await?;
        self.site_note(json!({"caller_location":address}));
        let understanding = self.fork();
        let understood = understanding
            .site_json(
                "site_understand",
                json!({"query":question,"categories":catalog["categories"],"address":address}),
                |v| {
                    let Some(ids) = v["category_ids"].as_array() else {
                        return false;
                    };
                    let mut unique = HashSet::new();
                    ids.iter().all(|id| {
                        id.as_str().is_some_and(|key| unique.insert(key))
                            && catalog["categories"]
                                .as_array()
                                .is_some_and(|cs| cs.iter().any(|c| c["id"] == *id))
                    }) && v["targets"].as_array().is_some_and(|ts| {
                        ts.len() <= 16
                            && (ids.is_empty() || !ts.is_empty())
                            && ts.iter().all(|t| {
                                t["country_explicit"].is_boolean()
                                    && t["location"].is_string()
                                    && t["location_kind"].as_str().is_some_and(|kind| {
                                        ["place", "market", "station", "identifier", "route"]
                                            .contains(&kind)
                                    })
                                    && sites::constraints(&t["constraints"])
                                    && t["country"].as_str().is_some_and(sites::country)
                                    && t["question"].as_str().is_some_and(|s| !s.trim().is_empty())
                            })
                    })
                },
            )
            .await;
        let mut understood = match understood {
            Ok(v) => v,
            Err(e) if crate::engine::terminal(&e) => return Err(e),
            Err(e) => {
                self.site_note(json!({"classification_error":e.code}));
                return Err(e);
            }
        };
        let category_ids = understood["category_ids"].as_array().unwrap().clone();
        if category_ids.is_empty() {
            self.site_note(json!({"understanding":understood,"fallback":"ordinary","reason":"no_matching_category"}));
            return Ok(None);
        }
        understood["category_names"] = json!(
            catalog["categories"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|c| category_ids.contains(&c["id"]))
                .map(|c| &c["name"])
                .collect::<Vec<_>>()
        );
        self.site_note(json!({"understanding":understood}));
        let mut tasks = Vec::new();
        let mut uncovered = 0;
        for target in understood["targets"].as_array().unwrap() {
            let mut target = target.clone();
            if let Some(day) = oas_domain::site_flow::reference_date(question, &self.query_context)
            {
                target["reference_date"] = json!(day);
            }
            let location = if target["location"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty())
            {
                target["location"].clone()
            } else {
                if target["country"].as_str().is_some_and(|c| !c.is_empty()) {
                    target["country"].clone()
                } else {
                    command
                        .region
                        .clone()
                        .map(Value::String)
                        .unwrap_or(Value::Null)
                }
            };
            let resolved = if target["location_kind"] == "place" {
                self.site_io("geo", &json!({"address":location})).await?
            } else {
                json!({"raw":location,"state":"not_geographic","country":null,"candidates":[]})
            };
            if target["country_explicit"] != true && resolved["country"].is_string() {
                target["country"] = resolved["country"].clone();
            } else if target["country_explicit"] != true
                && resolved["state"] == "ambiguous"
                && resolved["candidates"]
                    .as_array()
                    .is_some_and(|c| !c.is_empty())
            {
                target["country"] = json!("");
            }
            target["country_basis"] = json!(if target["country_explicit"] == true {
                "question"
            } else if resolved["country"].is_string() {
                "local_data"
            } else {
                "model_or_unresolved"
            });
            target["location_resolution"] = resolved;
            self.site_note(json!({"resolved_target":target}));
            let country = target["country"].as_str().unwrap_or("");
            let candidates = pages
                .iter()
                .filter(|p| category_ids.contains(&p["category_id"]))
                .cloned()
                .collect::<Vec<_>>();
            let mut specific = Vec::new();
            let mut defaults = Vec::new();
            for page in candidates {
                if page["country"].as_str().unwrap_or("").is_empty() {
                    defaults.push(page);
                } else if !country.is_empty() && page["country"] == country {
                    specific.push(page);
                }
            }
            let query = target["question"].as_str().unwrap_or(question);
            let mut planned = if specific.is_empty() {
                Vec::new()
            } else {
                self.site_plan(&specific, query, &target).await?
            };
            if planned.is_empty() && !defaults.is_empty() {
                planned = self.site_plan(&defaults, query, &target).await?;
            }
            if planned.is_empty() {
                uncovered += 1;
                self.site_note(json!({"uncovered_target":target,"reason":"no_applicable_pages"}));
            }
            tasks.extend(
                planned
                    .into_iter()
                    .map(|(p, params, constraints)| (p, params, constraints, query.to_owned())),
            );
        }
        if tasks.is_empty() {
            self.site_note(json!({"fallback":"ordinary","reason":"no_applicable_pages"}));
            return Ok(None);
        }
        self.cache_blocked
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let mut dedup = HashSet::new();
        tasks.retain(|(p, parameters, constraints, _)| {
            let mut key = json!([
                p["id"],
                p["capability_id"],
                p["query_mode"],
                parameters,
                constraints
            ]);
            key.sort_all_objects();
            dedup.insert(key.to_string())
        });
        let total = tasks.len();
        let material_deadline = self.total_deadline;
        let jobs=tasks.into_iter().enumerate().map(|(order,(page,parameters,constraints,query))|{
            let mut child=self.fork();child.deadline=material_deadline;
            async move {
                let result=child.site_run_page(&page,&parameters,&constraints,&query,false).await;
                child.site_note(json!({"page_id":page["id"],"title":page["name"],"parameters":parameters,"status":if result.is_ok(){"complete"}else{"error"},
                    "error":result.as_ref().err().map(|e|&e.code),"result":result.as_ref().ok()}));
                (order,page,result)
            }
        });
        let mut results = stream::iter(jobs)
            .buffer_unordered(4)
            .collect::<Vec<_>>()
            .await;
        results.sort_by_key(|(order, _, _)| *order);
        let mut hits = Vec::<Hit>::new();
        let mut failures = 0;
        let mut last = None;
        for (_, page, result) in results {
            match result {
                Err(error) => {
                    if crate::engine::terminal(&error) {
                        return Err(error);
                    }
                    failures += 1;
                    last = Some(error);
                }
                Ok(value) => {
                    if value["result"]["empty"] == true {
                        continue;
                    }
                    let body = verified_text(&value["result"]);
                    let result_url = verified_url(&page, &value["result"]);
                    let title = verified_title(&page, &value["result"]);
                    let article = if value["node"].is_object() {
                        Article::markdown(&title, &body)?
                    } else {
                        Article::plain_text(&title, &body)?
                    };
                    let call = value["call_id"].as_str().unwrap_or("").to_owned();
                    hits.push(Hit {
                        url: result_url,
                        title,
                        snippet: oas_domain::truncate(&article.text(), 4000),
                        summary: None,
                        cached_summary_key: None,
                        cache: None,
                        published_at: None,
                        coverage: Coverage::Full,
                        content: Some(article.markdown_text()),
                        rank: hits.len() + 1,
                        variant_id: "Q0".into(),
                        call_id: call,
                    });
                }
            }
        }
        if hits.is_empty() && (failures > 0 || uncovered > 0) {
            return Err(last.unwrap_or_else(|| sites::failed("SITE_COVERAGE_INCOMPLETE")));
        }
        self.site_note(json!({"planned":total,"failed":failures,"uncovered_targets":uncovered,"sources":hits.len()}));
        self.journal
            .lock()
            .unwrap()
            .plan_variants(&[(0, question.to_owned())]);
        self.journal.lock().unwrap().variant_result("Q0",if failures>0||uncovered>0{"partial"}else{"success"},
            Some(json!(hits.iter().map(|h|json!({"url":h.url,"title":h.title,"snippet":h.snippet,"rank":h.rank,"call_id":h.call_id})).collect::<Vec<_>>())),None);
        Ok(Some(SiteResults {
            hits,
            partial: failures > 0 || uncovered > 0,
        }))
    }
    pub(crate) async fn site_content(&self, url: &str) -> Result<Option<CallOutput>> {
        if self.engine.background {
            return Ok(None);
        }
        let catalog = self.site_io("catalog", &json!({})).await?;
        let target = url::Url::parse(url).map_err(|_| Error::invalid("url"))?;
        let mut matched = catalog["pages"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|p| {
                if p["enabled"] != true || p["protected"] != true {
                    return false;
                }
                let Ok(source) = url::Url::parse(p["url"].as_str().unwrap_or("")) else {
                    return false;
                };
                source.origin() == target.origin()
            })
            .cloned()
            .collect::<Vec<_>>();
        let specificity = |p: &Value| {
            let Ok(source) = url::Url::parse(p["url"].as_str().unwrap_or("")) else {
                return 0;
            };
            if target.path() == source.path()
                || target
                    .path()
                    .starts_with(&format!("{}/", source.path().trim_end_matches('/')))
            {
                source.path().len()
            } else {
                0
            }
        };
        matched.sort_by_key(|p| std::cmp::Reverse(specificity(p)));
        let Some(page) = matched.first() else {
            return Ok(None);
        };
        if matched
            .iter()
            .skip(1)
            .any(|p| specificity(p) == specificity(page) && p["account_id"] != page["account_id"])
        {
            return Err(sites::failed("SITE_ACCOUNT_AMBIGUOUS"));
        }
        self.cache_blocked
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let mut source = page.clone();
        source["target_url"] = json!(url);
        source["query_mode"] = json!("read");
        let result = self
            .site_run_page(
                &source,
                &json!({}),
                &json!({}),
                "读取这个目标页面的正文；必要时展开阅读全文或下一页。不要发起其他查询。",
                false,
            )
            .await?;
        let value = result["result"].clone();
        let article = self.article(&value).await?;
        let call = result["call_id"].as_str().unwrap_or("").to_owned();
        self.site_note(
            json!({"operation":"content","page_id":page["id"],"url":url,"verified":true}),
        );
        Ok(Some(CallOutput {
            value,
            article: Some(article),
            call_id: call,
        }))
    }
}
pub(super) fn verified_url(page: &Value, result: &Value) -> String {
    if matches!(
        result["validation"]["business"].as_str(),
        Some("script_author" | "platform_model" | "not_assessed")
    ) && let Some(url) = result["url"].as_str().and_then(|s| url::Url::parse(s).ok())
        && ["http", "https"].contains(&url.scheme())
        && url.username().is_empty()
        && url.password().is_none()
    {
        return url.to_string();
    }
    result["url"]
        .as_str()
        .or(result["final_url"].as_str())
        .and_then(oas_domain::canonical_url)
        .unwrap_or_else(|| page["url"].as_str().unwrap_or("").to_owned())
}
pub(super) fn verified_title(page: &Value, result: &Value) -> String {
    let title = result["title"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or(page["name"].as_str())
        .unwrap_or("");
    oas_domain::truncate(title, 500)
}
impl Run<'_> {
    pub(super) fn site_material(
        &self,
        call: &str,
        page: &Value,
        result: &Value,
        mut archive: Value,
    ) {
        let url = verified_url(page, result);
        let title = verified_title(page, result);
        let body = verified_text(result);
        let article = if page["target_url"].is_string() && page["query_mode"] == "read"
            || matches!(
                result["validation"]["business"].as_str(),
                Some("script_author" | "platform_model" | "not_assessed")
            ) {
            Article::markdown(&title, &body).or_else(|_| Article::plain_text(&title, &body))
        } else {
            Article::plain_text(&title, &body)
        };
        if let Ok(article) = article {
            let mut material = json!({"title":title,"final_url":url,"media_type":"text/markdown","body":article.markdown_text()});
            if archive["archive_body"]
                .as_str()
                .is_some_and(|s| !s.is_empty())
            {
                material["media_type"] = json!("text/html");
                material["archive_body"] = archive["archive_body"].take();
                if archive["layout"]["srcdoc"].is_string() {
                    material["layout"] = archive["layout"].take();
                }
            }
            if !material["layout"]["srcdoc"].is_string() {
                material["_site_archive_reason"] = json!(match archive["reason"].as_str() {
                    Some("site_archive_budget") => "site_archive_budget",
                    Some("site_archive_byte_limit") => "site_archive_byte_limit",
                    _ => "site_archive_unavailable",
                });
            }
            self.material(
                call,
                &url,
                &material,
                Some(&article),
                Some(crate::calls::MaterialOrigin::SiteResult),
            );
        }
    }
}
fn verified_text(result: &Value) -> String {
    let body = result["body"].as_str().unwrap_or("");
    let mut seen = HashSet::new();
    let mut parts = Vec::new();
    for fact in result["facts"].as_array().into_iter().flatten() {
        if fact["year_from_submission"] == true && fact["value"].is_string() {
            let date = fact["value"].as_str().unwrap();
            // The executor proved the year from the actual submitted date and
            // its response; this is query provenance, never a scraped-at time.
            if !body.contains(date) {
                parts.push(format!(
                    "Verified query date (year from this submission): {date}"
                ));
            }
        }
        if let Some(text) = fact["text"].as_str().map(str::trim)
            && !text.is_empty()
            && !body.contains(text)
            && seen.insert(text)
        {
            parts.push(text.to_owned());
        }
    }
    parts.push(body.to_owned());
    parts.join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_proven_submission_year_is_labelled_separately_from_the_page_date() {
        let mut result = json!({"body":"Train result","facts":[{"field":"date","value":"2026-12-01","text":"12月01日","year_from_submission":true}]});
        assert!(
            verified_text(&result)
                .contains("Verified query date (year from this submission): 2026-12-01")
        );
        result["facts"][0]["year_from_submission"] = json!(false);
        assert!(!verified_text(&result).contains("2026-12-01"));
    }
    #[test]
    fn verified_material_keeps_location_and_answers_together_without_duplicate_headers() {
        let heading = "Weather in Beijing, Beijing Municipality, China";
        let mut result = json!({"body":"41 °F\nPassing clouds.","facts":[
            {"field":"city","value":"Beijing","text":heading},
            {"field":"country","value":"China","text":heading}
        ]});
        let text = verified_text(&result);
        assert!(text.contains(heading));
        assert!(text.contains("41 °F"));
        assert_eq!(text.matches(heading).count(), 1);
        result["body"] = json!(format!("{heading}\n41 °F"));
        assert_eq!(verified_text(&result).matches(heading).count(), 1);
    }
}

#[cfg(test)]
mod preservation_tests {
    use super::*;
    #[test]
    fn query_module_inputs_remain_conditions_even_if_the_model_only_checks_the_search_mode() {
        let page = json!({"fields":[{"key":"query","label":"Query","type":"text","required":true,"choices":[]}],"capabilities":[{"id":"module","validation":"platform_collection"}]});
        let mut query = json!({"capability_id":"module","parameters":{"query":"Apple"},"constraints":{"mode":"fulltext"}});
        assert_eq!(
            query_constraints(&page, &query).unwrap(),
            json!({"query":"Apple","mode":"fulltext"})
        );
        query["constraints"]["query"] = json!("Microsoft");
        assert!(query_constraints(&page, &query).is_err());
    }
    #[test]
    fn only_an_implicit_country_proven_by_the_place_resolver_and_every_entry_is_used_for_routing_alone()
     {
        let target = json!({"country":"CN","country_explicit":false,"country_basis":"local_data","location_kind":"place",
            "location_resolution":{"state":"resolved","country":"CN"},"constraints":{"country":"CN","city":"广州","date":"2026-12-03"}});
        let cn = json!({"country":"CN"});
        let effective = planning_target(&target, std::slice::from_ref(&cn));
        assert_eq!(
            effective["constraints"],
            json!({"city":"广州","date":"2026-12-03"})
        );
        assert_eq!(effective["routing_country"], "CN");
        for (field, value) in [
            ("country_explicit", json!(true)),
            ("location_kind", json!("market")),
            ("location_resolution", json!({"state":"ambiguous"})),
        ] {
            let mut explicit = target.clone();
            explicit[field] = value;
            assert_eq!(
                planning_target(&explicit, std::slice::from_ref(&cn))["constraints"]["country"],
                "CN"
            );
        }
        assert_eq!(
            planning_target(&target, &[json!({"country":""})])["constraints"]["country"],
            "CN"
        );
    }
    #[test]
    fn corrected_query_can_complete_outputs_without_changing_or_losing_conditions() {
        let original = json!({"page_id":"weather","mode":"read","parameters":{},"constraints":{"city":"广州","date":"2026-12-02"},"requested_outputs":null});
        let corrected = |outputs: Value| json!({"pages":[{"page_id":"weather","applicable":true,"queries":[{"mode":"read","parameters":{},"constraints":{"city":"广州","date":"2026-12-02"},"requested_outputs":outputs}]}]});
        assert!(preserves_groups(
            &corrected(json!(["天气", "气温"])),
            &json!([original.clone()])
        ));
        let mut retained = original;
        retained["requested_outputs"] = json!(["天气", "气温"]);
        assert!(preserves_groups(
            &corrected(json!(["气温", "天气", "更新时间"])),
            &json!([retained.clone()])
        ));
        assert!(!preserves_groups(
            &corrected(json!(["天气"])),
            &json!([retained.clone()])
        ));
        for field in ["city", "date"] {
            let mut changed = corrected(json!(["天气", "气温"]));
            changed["pages"][0]["queries"][0]["constraints"][field] = json!("changed");
            assert!(!preserves_groups(&changed, &json!([retained.clone()])));
        }
    }
}
