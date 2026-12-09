#[cfg(test)]
mod action_tests;
mod agent;
#[cfg(test)]
mod analysis_tests;
mod automatic_login;
mod collection;
mod flows;
mod login_model;
mod node;
mod routing;
mod selection;
use crate::{
    SiteInvocation,
    engine::{Engine, Execution, ExecutionContext, Run},
};
use futures::{StreamExt, stream};
use oas_domain::{Error, Result, Snapshot, id, sites, success};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio_util::sync::CancellationToken;

#[derive(Clone, Copy)]
struct PageExecution<'a> {
    wait_close: bool,
    recipe: Option<&'a Value>,
    learning_feedback: &'a Value,
    dispatched: Option<&'a std::sync::atomic::AtomicBool>,
}

struct BrowserGuard {
    background: bool,
    transport: Arc<dyn crate::Transport>,
    scheduler: oas_runtime::Scheduler,
    snapshot: Snapshot,
    handle: Option<Value>,
}
impl BrowserGuard {
    fn new(run: &Run<'_>, handle: Value) -> Self {
        Self {
            background: run.engine.background,
            transport: run.engine.transport.clone(),
            scheduler: run.engine.scheduler.clone(),
            snapshot: run.snapshot.clone(),
            handle: Some(handle),
        }
    }
    fn cleanup(&mut self, save: Option<bool>) {
        if let Some(handle) = self.handle.take() {
            let transport = self.transport.clone();
            let scheduler = self.scheduler.clone();
            let snapshot = self.snapshot.clone();
            let background = self.background;
            if let Ok(runtime) = tokio::runtime::Handle::try_current() {
                runtime.spawn(async move {
                    let mut input = json!({"handle":handle,"input":{"save":save.unwrap_or(false)}});
                    let cancel = CancellationToken::new();
                    let outcome = transport
                        .site(SiteInvocation {
                            background,
                            dispatched: None,
                            action: if save.is_some() { "close" } else { "cancel" },
                            input: &input,
                            snapshot: &snapshot,
                            scheduler: &scheduler,
                            request: "cleanup",
                            deadline: tokio::time::Instant::now() + Duration::from_secs(5),
                            cancel: &cancel,
                        })
                        .await;
                    if outcome.is_err() && save.is_some() {
                        input["input"] = json!({});
                        let _ = transport
                            .site(SiteInvocation {
                                background,
                                dispatched: None,
                                action: "cancel",
                                input: &input,
                                snapshot: &snapshot,
                                scheduler: &scheduler,
                                request: "cleanup",
                                deadline: tokio::time::Instant::now() + Duration::from_secs(3),
                                cancel: &cancel,
                            })
                            .await;
                    }
                });
            }
        }
    }
}
impl Drop for BrowserGuard {
    fn drop(&mut self) {
        self.cleanup(None);
    }
}
impl Run<'_> {
    pub(crate) async fn site_validate_access(&self, require_caller: bool) -> Result<()> {
        let access = self.site_access.lock().unwrap().clone();
        if access.is_empty() && !require_caller {
            return Ok(());
        }
        self.site_io("authorize", &json!({"access":access})).await?;
        Ok(())
    }
    fn site_register_access(&self, handle: &Value) {
        let access = json!({"caller_project_id":handle["project_id"],"administration":handle["administration"],"page_id":handle["page_id"],"page_project_id":handle["page_project_id"],"account_project_id":handle["account_project_id"],"page_version":handle["page_version"],"account_id":handle["account_id"],"credential_version":handle["credential_version"],"url":handle["url"]});
        let mut entries = self.site_access.lock().unwrap();
        if !entries.contains(&access) {
            entries.push(access);
        }
        self.journal.lock().unwrap().evidence["site_access"] = json!(*entries);
    }
    async fn site_io(&self, action: &str, input: &Value) -> Result<Value> {
        self.bounded(self.engine.transport.site(SiteInvocation {
            background: self.engine.background,
            dispatched: None,
            action,
            input,
            snapshot: self.snapshot,
            scheduler: &self.engine.scheduler,
            request: self.request,
            deadline: self.deadline,
            cancel: &self.cancel,
        }))
        .await
    }
    async fn site_command(&self, handle: &Value, action: &str, input: Value) -> Result<Value> {
        self.site_io(action, &json!({"handle":handle,"input":input}))
            .await
    }
    async fn site_json(
        &self,
        stage: &str,
        mut input: Value,
        valid: impl Fn(&Value) -> bool,
    ) -> Result<Value> {
        let mut failure = json!({"stage":stage});
        let mut transient_retries = 0;
        let mut model_calls = 0;
        let mut observation_reduced = false;
        for attempt in 0..2 {
            while !self
                .request_fits(self.model_endpoint()?, stage, &input)
                .await?
            {
                if !reduce_observation(&mut input) {
                    return Err(sites::failed("MODEL_CONTEXT_EXCEEDED"));
                }
                observation_reduced = true;
            }
            let outcome = loop {
                let outcome = self.model(stage, &input).await;
                model_calls += 1;
                let retry = matches!(
                    stage,
                    "site_plan"
                        | "site_understand"
                        | "site_analyze"
                        | "site_collect"
                        | "site_answer"
                        | "site_resolve_option"
                ) && model_calls < 3
                    && outcome.as_ref().is_err_and(|error| {
                        matches!(
                            error.code.as_str(),
                            "MODEL_FAILED" | "UPSTREAM_UNAVAILABLE" | "SERVICE_UNAVAILABLE"
                        )
                    });
                if !retry {
                    break outcome;
                }
                transient_retries += 1;
                let delay = Duration::from_secs(transient_retries);
                self.site_note(json!({"model_stage_retry":stage,"retry":transient_retries,"delay_ms":delay.as_millis()}));
                self.bounded(async {
                    tokio::time::sleep(delay).await;
                    Ok(())
                })
                .await?;
            };
            let rejected = match outcome {
                Ok(output)
                    if valid(&output.value)
                        && (stage != "site_plan"
                            || routing::preserves_groups(
                                &output.value,
                                &input["_correction"]["retain_groups"],
                            )) =>
                {
                    let mut value = output.value;
                    if let Some(object) = value.as_object_mut() {
                        for key in ["_usage", "_model_input", "_model_output"] {
                            object.remove(key);
                        }
                    }
                    if stage == "site_collect" && observation_reduced {
                        value["_observation_reduced"] = json!(true);
                    }
                    return Ok(value);
                }
                Ok(output) => {
                    failure = json!({"stage":stage,"reason":if stage=="site_plan" && !routing::preserves_groups(&output.value,&input["_correction"]["retain_groups"]) {"retained_query_changed"} else {"stage_contract_invalid"}});
                    if stage == "site_plan" {
                        failure["invalid"] = routing::validate_plan(
                            input["pages"]
                                .as_array()
                                .map(Vec::as_slice)
                                .unwrap_or_default(),
                            &output.value,
                        )
                        .err()
                        .map(|e| *e.details)
                        .unwrap_or(Value::Null);
                    }
                    let mut journal = self.journal.lock().unwrap();
                    let span = journal
                        .call(&output.call_id)
                        .and_then(|call| call["span_id"].as_str().map(str::to_owned));
                    journal.fail_call(&output.call_id, "SITE_MODEL_INVALID");
                    if let Some(span) = span.and_then(|id| journal.span(&id)) {
                        span["diagnostics"]["validation"] = failure.clone();
                    }
                    output.value
                }
                Err(mut e) if e.code == "MODEL_FORMAT_INVALID" => {
                    let rejected = e
                        .details
                        .get_mut("validation")
                        .and_then(Value::as_object_mut)
                        .and_then(|v| v.remove("_rejected_result"))
                        .unwrap_or(Value::Null);
                    if attempt != 0 || model_calls >= 3 {
                        return Err(e);
                    }
                    failure =
                        json!({"stage":stage,"reason":"tool_call_invalid","invalid":e.details});
                    rejected
                }
                Err(e) => return Err(e),
            };
            if attempt == 0 && model_calls < 3 {
                let mut repair = correction(stage, &input, &rejected);
                if !repair.is_object() {
                    repair = json!({"message":repair});
                }
                repair["validation"] = failure.clone();
                input["_correction"] = repair;
            } else {
                break;
            }
        }
        let mut error = sites::failed("SITE_MODEL_INVALID");
        error.details = Box::new(failure);
        Err(error)
    }
    async fn site_check_identity(&self, handle: &Value) -> Result<()> {
        let identity = &handle["identity"];
        if handle["account_id"].is_string() && identity["selector"].is_string() {
            let result = self
                .site_command(handle, "identity", identity.clone())
                .await;
            if let Err(error) = &result
                && !sites::authentication_failure(&error.code)
            {
                return Err(error.clone());
            }
            let matches = result
                .as_ref()
                .ok()
                .and_then(|v| v["url"].as_str())
                .and_then(|s| url::Url::parse(s).ok())
                .zip(handle["url"].as_str().and_then(|s| url::Url::parse(s).ok()))
                .is_some_and(|(actual, expected)| actual.origin() == expected.origin());
            if !matches {
                let _ = self
                    .site_command(handle, "close", json!({"save":false,"expired":true}))
                    .await;
                return Err(sites::authentication());
            }
        }
        Ok(())
    }
    async fn site_management(&mut self, kind: &str, input: &Value) -> Result<Value> {
        match kind {
            "analysis" => {
                let opened=self.site_io("open",&json!({"url":input["url"],"account_id":input["account_id"],"manual":false})).await?;
                let handle = opened["handle"].clone();
                let _guard = BrowserGuard::new(self, handle.clone());
                self.site_register_access(&handle);
                self.site_check_identity(&handle).await?;
                let observation = opened["observation"].clone();
                if observation["auth_wall"] == true {
                    return Err(sites::authentication());
                }
                let controls = observation["controls"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                let result = self
                    .site_json(
                        "site_analyze",
                        json!({"url":input["url"],"page":oas_domain::site_analysis::project(&observation)}),
                        |v| analysis_schema(v, input, &controls),
                    )
                    .await?;
                if result["auth_needed"] == true {
                    return Err(sites::authentication());
                }
                let mut page = json!({"name":result["title"],"url":input["url"],"country":result["country"].as_str().unwrap_or(""),
                    "fields":[],"protected":result["auth_needed"]==true||input["account_id"].is_string(),"enabled":true,"account_id":input["account_id"],"allowed_origins":[]});
                let mut evidence = Vec::new();
                for field in result["fields"].as_array().cloned().unwrap_or_default() {
                    evidence.push(json!({"field":field["key"],"ref":field["ref"],"observed":controls.iter().find(|c|c["ref"]==field["ref"])}));
                }
                page["fields"] = json!(oas_domain::site_analysis::fields(
                    &result["fields"],
                    &controls
                )?);
                sites::validate("pages", &page)?;
                self.site_command(
                    &handle,
                    "close",
                    json!({"save":handle["account_id"].is_string()}),
                )
                .await?;
                Ok(
                    json!({"page":page,"category":result["category"],"evidence":evidence,"result_fields":result["result_fields"],"verification":"trial_required"}),
                )
            }
            "login_open" => {
                let opened=self.site_io("open",&json!({"page_id":input["page_id"],"url":input["url"],"account_id":input["account_id"],"manual":true})).await?;
                self.site_register_access(&opened["handle"]);
                Ok(opened)
            }
            "login_finish" => {
                let handle = &input["handle"];
                self.site_register_access(handle);
                self.site_command(
                    handle,
                    "act",
                    json!({"action":{"action":"navigate","url":handle["url"]}}),
                )
                .await?;
                let observation = self
                    .site_command(handle, "observe", json!({"auth":true}))
                    .await?;
                if observation["auth_wall"] == true
                    || observation["source_status"]
                        .as_u64()
                        .is_some_and(|s| s >= 400)
                {
                    return Err(sites::authentication());
                }
                let target = url::Url::parse(handle["url"].as_str().unwrap_or(""))
                    .map_err(|_| sites::authentication())?;
                let actual = url::Url::parse(observation["url"].as_str().unwrap_or(""))
                    .map_err(|_| sites::authentication())?;
                if actual.origin() != target.origin()
                    || !(actual.path() == target.path()
                        || actual
                            .path()
                            .starts_with(&format!("{}/", target.path().trim_end_matches('/'))))
                {
                    return Err(sites::authentication());
                }
                let mut identity=self.site_command(handle,"identity",json!({"ref":input["ref"],"selector":input["selector"],"expected":input["expected_identity"]})).await?;
                let mut identity_url = url::Url::parse(identity["url"].as_str().unwrap_or(""))
                    .map_err(|_| sites::authentication())?;
                if identity_url != actual {
                    return Err(sites::authentication());
                }
                identity_url.set_query(None);
                identity_url.set_fragment(None);
                identity["url"] = json!(identity_url.as_str());
                let article = self.site_command(handle, "article", json!({})).await?;
                if article["body"].as_str().is_none_or(|s| s.trim().is_empty()) {
                    return Err(sites::authentication());
                }
                self.site_command(handle, "close", json!({"save":true,"identity":identity}))
                    .await?;
                Ok(
                    json!({"authenticated":true,"identity":identity,"verified_at":chrono::Utc::now()}),
                )
            }
            "trial" => {
                let catalog = self.site_io("catalog", &json!({})).await?;
                let mut page = catalog["pages"]
                    .as_array()
                    .and_then(|pages| pages.iter().find(|p| p["id"] == input["page_id"]))
                    .cloned()
                    .ok_or_else(|| Error::invalid("page_id"))?;
                page["_flow_force"] = json!(input["relearn"] == true);
                page["request_date"] =
                    json!(oas_domain::site_fields::request_date(&self.query_context));
                if input["_node_page_version"].is_number()
                    && input["_node_page_version"] != page["version"]
                {
                    return Err(sites::conflict());
                }
                if let Some(source) = input["node_source"].as_str() {
                    let metadata = oas_domain::site_node::metadata(source)?.unwrap_or(json!({}));
                    let description = metadata
                        .get("description")
                        .filter(|v| v.is_string())
                        .cloned()
                        .or_else(|| {
                            page["node"]
                                .get("description")
                                .filter(|v| v.is_string())
                                .cloned()
                        })
                        .unwrap_or(page["name"].clone());
                    let outputs = metadata
                        .get("requested_outputs")
                        .filter(|v| v.is_array())
                        .cloned()
                        .or_else(|| {
                            page["node"]
                                .get("requested_outputs")
                                .filter(|v| v.is_array())
                                .cloned()
                        })
                        .unwrap_or(json!(["查询结果与来源"]));
                    page["_node_override"] = json!({"source":source,"sha256":oas_domain::cache::hash(source),"sdk_version":oas_domain::site_node::SDK_VERSION,
                        "description":description,"requested_outputs":outputs,"scope":metadata.get("scope").unwrap_or(&page["node"]["scope"])});
                }
                page["_node_debug"] = json!(input["parameters"].is_object());
                if input["_node_epoch"].is_number() {
                    page["_node_formal_trial"] = json!(true);
                    page["_node_expected_epoch"] = input["_node_epoch"].clone();
                }
                if page["node"].is_object() || page["_node_override"].is_object() {
                    let node = if page["_node_override"].is_object() {
                        &page["_node_override"]
                    } else {
                        &page["node"]
                    };
                    let capability = oas_domain::site_node::execution_capability(&page, node)
                        .ok_or_else(|| sites::failed("SITE_QUERY_UNSUPPORTED"))?;
                    page["capabilities"] = json!([capability]);
                }
                let planned = if input["parameters"].is_object() {
                    let parameters = if input["mode"] == "read" {
                        if input["parameters"]
                            .as_object()
                            .is_none_or(|p| !p.is_empty())
                        {
                            return Err(Error::invalid("parameters"));
                        }
                        json!({})
                    } else {
                        json!(sites::parameters(&page, &input["parameters"])?)
                    };
                    let constraints = input
                        .get("constraints")
                        .cloned()
                        .unwrap_or_else(|| parameters.clone());
                    let mut source = page.clone();
                    source["query_mode"] = json!(input["mode"].as_str().unwrap_or("query"));
                    source["capability_id"] = input["capability_id"].clone();
                    source["reference_date"] = json!(oas_domain::site_flow::reference_date(
                        input["query"].as_str().unwrap_or(""),
                        &self.query_context
                    ));
                    let constraints = routing::query_constraints(
                        &source,
                        &json!({
                            "mode":source["query_mode"],"parameters":parameters,"constraints":constraints
                        }),
                    )?;
                    source["requested_outputs"] =
                        input.get("requested_outputs").cloned().unwrap_or(json!([]));
                    vec![(source, parameters, constraints)]
                } else {
                    self.site_plan(
                        std::slice::from_ref(&page),
                        input["query"].as_str().unwrap_or(""),
                        &json!({}),
                    )
                    .await?
                };
                if planned.is_empty() {
                    return Err(sites::failed("SITE_QUERY_UNSUPPORTED"));
                }
                if page["_node_formal_trial"] == true {
                    self.site_io("task_progress",&json!({"progress":{"phase":"executing","query":input["query"],"planned_queries":planned.iter().map(|(p,params,conditions)|json!({"page_id":p["id"],"parameters":params,"constraints":conditions,"requested_outputs":p["requested_outputs"]})).collect::<Vec<_>>()}})).await?;
                }
                let query = input["query"].as_str().unwrap_or("");
                let group_cancel = self.cancel.child_token();
                let jobs =
                    planned
                        .into_iter()
                        .enumerate()
                        .map(|(order, (page, params, constraints))| {
                            let mut child = self.fork();
                            child.cancel = group_cancel.clone();
                            let group_cancel = group_cancel.clone();
                            async move {
                                let outcome = child
                                    .site_run_page(&page, &params, &constraints, query, true)
                                    .await;
                                if outcome
                                    .as_ref()
                                    .is_err_and(|error| error.code == "SITE_LOGIN_REQUIRES_USER")
                                {
                                    group_cancel.cancel();
                                }
                                (order, page, params, constraints, outcome)
                            }
                        });
                let mut finished = stream::iter(jobs)
                    .buffer_unordered(4)
                    .collect::<Vec<_>>()
                    .await;
                finished.sort_by_key(|(order, _, _, _, _)| *order);
                let mut results = Vec::new();
                let mut last = None;
                for (_, page, params, constraints, outcome) in finished {
                    match outcome {
                        Ok(result) => results.push(result),
                        Err(error) => {
                            let failure = error.envelope(self.request, self.lang)["error"].clone();
                            results.push(json!({"page_id":page["id"],"parameters":params,"constraints":constraints,"verified":false,"error":failure}));
                            if last.as_ref().is_none_or(|previous: &Error| {
                                previous.code != "SITE_LOGIN_REQUIRES_USER"
                            }) {
                                last = Some(error);
                            }
                        }
                    }
                }
                self.site_note(json!({"trial_queries":results}));
                let mut publication = Value::Null;
                if last.is_none()
                    && results
                        .iter()
                        .all(|r| r["flow_replay"] == true && r["_flow_recipe"].is_object())
                {
                    let mut recipes = Vec::new();
                    for result in &results {
                        if !recipes.contains(&result["_flow_recipe"]) {
                            recipes.push(result["_flow_recipe"].clone());
                        }
                    }
                    self.site_validate_access(true).await?;
                    let superseded: std::collections::BTreeSet<_> = results
                        .iter()
                        .flat_map(|r| r["_superseded_programs"].as_array().into_iter().flatten())
                        .filter_map(Value::as_str)
                        .collect();
                    publication = json!({"recipes":recipes,"sample":input,"superseded":superseded,
                        "attempts":results.iter().filter_map(|r|r["flow"]["attempts"].as_u64()).max().unwrap_or(1)});
                }
                for result in &mut results {
                    if let Some(object) = result.as_object_mut() {
                        object.remove("_flow_recipe");
                        object.remove("_superseded_programs");
                    }
                }
                let Some(mut result) = results.iter().find(|r| sites::query_completed(r)).cloned()
                else {
                    let mut error = last.unwrap_or_else(|| sites::failed("SITE_QUERY_UNSUPPORTED"));
                    error.details = Box::new(json!({"queries":results,"cause":error.details}));
                    return Err(error);
                };
                result["partial"] = json!(last.is_some());
                result["verified"] =
                    json!(last.is_none() && results.iter().all(|r| r["verified"] == true));
                result["planning_mode"] = json!(if input["parameters"].is_object() {
                    "parameter_debug"
                } else {
                    "natural_language"
                });
                result["question"] = input["query"].clone();
                result["queries"] = json!(results);
                result["_workflow"] = publication;
                Ok(result)
            }
            _ => Err(Error::invalid("kind")),
        }
    }
}
fn reduce_observation(input: &mut Value) -> bool {
    let terms: Vec<String> = ["parameters", "constraints"]
        .iter()
        .flat_map(|key| {
            input[*key]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(_, v)| v)
        })
        .filter_map(|value| {
            value
                .as_str()
                .map(str::to_lowercase)
                .or_else(|| value.is_number().then(|| value.to_string()))
        })
        .filter(|s| !s.is_empty())
        .collect();
    if let Some(regions) = input["observation"]["regions"].as_array_mut() {
        let mut changed = false;
        for region in regions.iter_mut() {
            if let Some(text) = region["text"].as_str().filter(|s| s.chars().count() > 200) {
                region["text"] = json!(oas_domain::truncate(
                    text,
                    (text.chars().count() / 2).max(200)
                ));
                changed = true;
            }
        }
        if changed {
            input["observation"]["preview_truncated"] = json!(true);
        } else if regions.len() > 8 {
            // Short previews can still overflow the context through sheer count.
            // Rank the current real references; never synthesize or truncate material.
            regions.sort_by_cached_key(|region| {
                let text = region["text"].as_str().unwrap_or("").to_lowercase();
                let semantic = match region["tag"].as_str() {
                    Some("main" | "article") => 40,
                    Some("table" | "tbody" | "ul" | "ol" | "dl") => 25,
                    Some("h1" | "h2" | "h3" | "h4") => 15,
                    _ => 5,
                };
                std::cmp::Reverse(
                    semantic
                        + 24 * terms
                            .iter()
                            .filter(|term| text.contains(term.as_str()))
                            .count(),
                )
            });
            regions.truncate(regions.len().div_ceil(2).max(8));
            input["observation"]["truncated"] = json!(true);
            return true;
        }
        return changed;
    }
    let view = if input["observation"].is_object() {
        "observation"
    } else {
        "page"
    };
    let mut preview = input[view].clone();
    sites::compact_observation(&mut preview);
    let key = ["controls", "results"]
        .into_iter()
        .filter(|key| {
            input[view][*key]
                .as_array()
                .is_some_and(|rows| rows.len() > 8)
        })
        .max_by_key(|key| preview[*key].to_string().len());
    let Some(key) = key else {
        return false;
    };
    let rows = input[view][key].as_array_mut().unwrap();
    rows.truncate(rows.len().div_ceil(2));
    input[view]["truncated"] = json!(true);
    true
}
fn correction(stage: &str, input: &Value, rejected: &Value) -> Value {
    if stage == "site_step" {
        let required_writes = if input["mode"] == "query" && input["learning_writes"].is_array() {
            oas_domain::site_flow::default_writes(
                rejected,
                &input["observation"],
                &input["parameters"],
                &input["learning_writes"],
            )
        } else {
            Vec::new()
        };
        if input["mode"] == "query"
            && input["submission_id"].is_null()
            && rejected["action"]["action"] == "finish"
        {
            let controls = input["observation"]["controls"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|c| {
                    c["disabled"] != true
                        && (matches!(
                            c["tag"].as_str(),
                            Some("input" | "select" | "textarea" | "button")
                        ) || c["navigation_href"].is_string()
                            || c["candidate_for"].is_string()
                            || c["label"] == "Search")
                })
                .take(12)
                .map(|c| json!({"ref":c["ref"],"label":c["label"],"tag":c["tag"],"name":c["name"]}))
                .collect::<Vec<_>>();
            return json!({"message":"本轮是 query 模式，尚未提交。先实际填写 required_parameter_writes 中的默认字段，再提交。当前不能提前 finish；只返回下一项真实表单动作或打开可见结果链接。优先向匹配输入框 fill 计划值，必要时选候选，再点击查询或在搜索框 submit。即使已看见合适的结果，也必须获取本轮回执。确实无操作可做时返回 error，不得重复 finish。","parameters":input["parameters"],"current_controls":controls,"required_parameter_writes":required_writes});
        }
        let results = input["observation"]["results"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        let current = |reference: &Value| {
            reference.is_string() && results.iter().any(|r| r["ref"] == *reference)
        };
        let invalid_facts = rejected["facts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|fact| !current(&fact["ref"]))
            .map(|fact| json!({"field":fact["field"],"ref":fact["ref"]}))
            .take(64)
            .collect::<Vec<_>>();
        let invalid_content = rejected["content_refs"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|reference| !current(reference))
            .take(64)
            .cloned()
            .collect::<Vec<_>>();
        let examples = results.iter().take(8).map(|r| json!({"ref":r["ref"],"text":oas_domain::truncate(r["text"].as_str().unwrap_or(""),100)})).collect::<Vec<_>>();
        let pending = input["observation"]["controls"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|c| c["candidate_for"].is_string())
            .map(|c| json!({"ref":c["ref"],"label":c["label"],"candidate_for":c["candidate_for"]}))
            .take(8)
            .collect::<Vec<_>>();
        let parameter_controls = input["observation"]["controls"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|c| sites::is_parameter_control(c))
            .take(32)
            .map(|c| json!({"ref":c["ref"],"name":c["name"],"label":c["label"]}))
            .collect::<Vec<_>>();
        json!({"message":"纠正上次函数调用。学习时须先实际填写 required_parameter_writes 中的默认字段，再提交，不能仅依赖默认值。fill/select.value 必须使用 parameters 原值；parameter_refs.key 是参数键，value 只能是 parameter_controls 的控件 ref，不能填参数值。mode=query 且尚无 submission_id 时先提交查询或访问已展示的结果链接，不能直接 finish。存在 pending_candidates 时先确认准确候选。finish.facts 按 required_facts 原样覆盖条件；content_refs 和 empty_ref 只引用当前结果，不臆造答案。此阶段只选引用，不比较或推算数值；缺少所需模块时 read 展开完整观察。","required_parameter_writes":required_writes,"required_facts":input["constraints"],"parameter_controls":parameter_controls,"invalid_fact_refs":invalid_facts,"invalid_content_refs":invalid_content,"current_result_examples":examples,"pending_candidates":pending})
    } else if stage == "site_understand" {
        let required = [
            "question",
            "location",
            "location_kind",
            "country",
            "country_explicit",
            "constraints",
        ];
        let missing=rejected["targets"].as_array().into_iter().flatten().enumerate().map(|(index,target)|{
            json!({"index":index,"missing":required.iter().filter(|key|target.get(**key).is_none()).collect::<Vec<_>>()})
        }).collect::<Vec<_>>();
        json!({"message":"targets 每项必须包含全部 required_target_fields。question 是针对该目标保留原条件的查询字符串，不能省略或用 requested_outputs 替代。仅一个目标且不需要改写时可复制 original_query。只返回完整 schema。","required_target_fields":required,"missing_target_fields":missing,"original_query":input["query"]})
    } else if stage == "site_resolve_option" {
        json!({"message":"只选择当前 candidates 中真实且唯一匹配原始目标及父条件的引用。not_found 的 search_text 必须是尚未尝试的保留同一目标的搜索词，或 null；不能重复当前 search_text 或 attempted_searches，也不能用无依据的大小写/空格变体循环。无有效新词就返回 null，不修改原始条件。","attempted_searches":input["attempted_searches"],"current_search_text":input["search_text"]})
    } else if stage == "site_plan" {
        let pages = input["pages"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let error = routing::validate_plan(pages, rejected).err();
        json!({"message":"按每个网页自己的字段重新提交完整 pages。纠正错误组的参数名称、必填项、类型或选项。保留 retain_groups 中每组的网页、参数、约束和输出项。某网页没有合法组且用户未提供必填值时，可标为 applicable=false、queries=[] 并给出非空 reason 说明。","invalid":error.map(|e|e.details),"retain_groups":routing::valid_groups(pages,rejected)})
    } else if stage == "site_analyze" {
        let invalid = rejected["fields"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|field| {
                !["text", "date", "number", "enum"].contains(&field["type"].as_str().unwrap_or(""))
            })
            .map(|field| json!({"key":field["key"],"type":field["type"]}))
            .take(64)
            .collect::<Vec<_>>();
        let controls = input["page"]["controls"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let invalid_refs = rejected["fields"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|field| {
                let observed = controls.iter().find(|c| c["ref"] == field["ref"]);
                if observed.is_some_and(analysis_input_control) {
                    return None;
                }
                Some(json!({"key":field["key"],"ref":field["ref"],"observed_tag":observed.map(|c|&c["tag"]),
                    "reason":if observed.is_some() {"unsupported_control_tag"} else {"unknown_control_ref"}}))
            })
            .take(64)
            .collect::<Vec<_>>();
        let validation_error=oas_domain::site_analysis::fields(&rejected["fields"],controls).and_then(|fields|sites::validate("pages",&json!({"name":rejected["title"],"url":input["url"],"country":rejected["country"],"fields":fields,"protected":false,"account_id":null}))).err().map(|e|json!({"code":e.code,"details":e.details}));
        let supported=controls.iter().filter(|c|analysis_input_control(c)).take(64).map(|c|json!({"ref":c["ref"],"tag":c["tag"],"role":c["role"],"type":c["type"],"label":c["label"]})).collect::<Vec<_>>();
        json!({"message":"纠正上次分析 JSON。仅支持 text/date/number/enum。ref 必须指向本次实际输入或具有 combobox/listbox/aria-haspopup=listbox 语义的选择器，普通按钮不能冒充字段。选择器可能是 button/div，依据真实角色而不是仅依据标签判断。depends_on 引用本次字段 key，不能使用 ref、label、未知键或自依赖。非枚举的 choices 可为 [] 或 null，原生选项由宿主写入，不能编造。已有有效默认值的筛选可设可选；无法表达的必需控件返回 error，不省略后声称支持。分类包含 name、description。","allowed_field_types":["text","date","number","enum"],"allowed_field_tags":["input","select","textarea"],"allowed_field_roles":["combobox","listbox"],"supported_field_refs":supported,"validation_error":validation_error,"invalid_field_types":invalid,"invalid_field_refs":invalid_refs})
    } else {
        json!(
            "上次输出不符合本阶段的 JSON schema，请检查字段类型、ID、国家代码、查询条件和必填项。只返回本阶段规定的 JSON。"
        )
    }
}
impl Engine {
    pub async fn site_task(
        &self,
        kind: &str,
        input: Value,
        snapshot: Snapshot,
        context: ExecutionContext,
    ) -> Execution {
        let mut run = Run::new(self, &snapshot, &context);
        run.cache_blocked
            .store(true, std::sync::atomic::Ordering::SeqCst);
        run.query_context = json!({"region":input["region"],"current_time":input["current_time"],"local_time":chrono::Local::now().to_rfc3339()});
        let outcome = tokio::time::timeout_at(context.deadline, async {
            let value = run.site_management(kind, &input).await;
            run.site_validate_access(true).await?;
            value
        })
        .await;
        let response = match outcome {
            Ok(Ok(mut value)) => {
                value["_access"] = json!(*run.site_access.lock().unwrap());
                success(&context.request_id, value)
            }
            Ok(Err(error)) => error.envelope(&context.request_id, &context.ui_language),
            Err(_) => {
                context.cancel.cancel();
                Error::timeout().envelope(&context.request_id, &context.ui_language)
            }
        };
        run.finish(response).await
    }
}
fn key(value: &Value) -> String {
    value
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}
fn facts_cover(value: &Value, _parameters: &Value, constraints: &Value) -> bool {
    let facts = value["facts"].as_array().cloned().unwrap_or_default();
    constraints
        .as_object()
        .into_iter()
        .flat_map(|m| m.iter())
        .all(|(field, expected)| {
            if expected.is_number() {
                return facts.iter().any(|fact| {
                    fact["field"] == *field
                        && fact["value"].is_number()
                        && if let (Some(a), Some(b)) = (expected.as_i64(), fact["value"].as_i64()) {
                            a == b
                        } else if let (Some(a), Some(b)) =
                            (expected.as_u64(), fact["value"].as_u64())
                        {
                            a == b
                        } else {
                            expected.as_f64() == fact["value"].as_f64()
                        }
                });
            }
            let expected = if expected.is_string() {
                key(expected)
            } else {
                expected.to_string()
            };
            facts.iter().any(|fact| {
                fact["field"] == *field
                    && (if fact["value"].is_string() {
                        key(&fact["value"])
                    } else {
                        fact["value"].to_string()
                    }) == expected
            })
        })
}
fn analysis_input_control(control: &Value) -> bool {
    oas_domain::site_analysis::input_control(control)
}
fn analysis_schema(value: &Value, input: &Value, controls: &[Value]) -> bool {
    if !value["auth_needed"].is_boolean()
        || !value["result_fields"].as_array().is_some_and(|r| {
            r.len() <= 64
                && r.iter().all(|v| {
                    v.as_str()
                        .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 250)
                })
        })
    {
        return false;
    }
    let Some(fields) = value["fields"].as_array() else {
        return false;
    };
    let mut normalized = Vec::new();
    for field in fields {
        if !controls
            .iter()
            .any(|c| c["ref"] == field["ref"] && analysis_input_control(c))
        {
            return false;
        }
        normalized.push(field.clone());
    }
    let Ok(normalized) = oas_domain::site_analysis::fields(&json!(normalized), controls) else {
        return false;
    };
    sites::validate("pages",&json!({"name":value["title"],"url":input["url"],"country":value["country"].as_str().unwrap_or(""),"fields":normalized,
        "protected":input["account_id"].is_string(),"account_id":input["account_id"]})).is_ok()
        && sites::validate("categories",&value["category"]).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn context_reduction_does_not_discard_answers_before_large_control_lists() {
        let controls = (0..160)
            .map(|i| json!({"ref":i.to_string(),"label":"menu item ".repeat(30)}))
            .collect::<Vec<_>>();
        let results = (0..32)
            .map(|i| json!({"ref":format!("result:{i}"),"text":"address ".repeat(12)}))
            .collect::<Vec<_>>();
        let mut input = json!({"observation":{"controls":controls,"results":results}});
        assert!(reduce_observation(&mut input));
        assert_eq!(
            input["observation"]["results"].as_array().unwrap().len(),
            32
        );
        assert_eq!(
            input["observation"]["controls"].as_array().unwrap().len(),
            80
        );
    }
    #[test]
    fn short_region_lists_reduce_by_relevance_without_losing_the_actual_query_result() {
        let mut regions: Vec<_> = (0..120).map(|n|json!({"ref":format!("paragraph:{n}"),"tag":"p","text":format!("Neighboring paragraph {n}")})).collect();
        regions.push(json!({"ref":"actual-result","tag":"main","text":"Query conditions: Tokyo | 2026-12-06 | Temperature; Forecast value: 12 degrees"}));
        let mut input = json!({"parameters":{"city":"Tokyo","date":"2026-12-06","metric":"Temperature"},"requested_outputs":["Forecast value"],"observation":{"regions":regions}});
        let mut steps = 0;
        while reduce_observation(&mut input) {
            steps += 1;
            assert!(steps < 10);
            assert!(
                input["observation"]["regions"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|r| r["ref"] == "actual-result")
            );
        }
        assert_eq!(input["observation"]["regions"].as_array().unwrap().len(), 8);
        assert_eq!(input["observation"]["truncated"], true);
        assert_eq!(input["parameters"]["date"], "2026-12-06");
        assert_eq!(input["requested_outputs"], json!(["Forecast value"]));
    }
}
