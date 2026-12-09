use super::*;
use oas_domain::{SiteExecution, site_flow};
use std::sync::atomic::{AtomicBool, Ordering};

pub(super) struct FailureRegistration {
    transport: Arc<dyn crate::Transport>,
    scheduler: oas_runtime::Scheduler,
    snapshot: Snapshot,
    input: Value,
    request: String,
    deadline: tokio::time::Instant,
    cancel: CancellationToken,
    started: AtomicBool,
    done: bool,
    force: bool,
    action: &'static str,
}
impl FailureRegistration {
    fn new(run: &Run<'_>, page: &Value, flow_version: &Value, sample: Value) -> Self {
        Self {
            transport: run.engine.transport.clone(),
            scheduler: run.engine.scheduler.clone(),
            snapshot: run.snapshot.clone(),
            input: json!({"page_id":page["id"],"page_version":page["version"],"flow_version":flow_version,"sample":sample,"code":"REQUEST_TIMEOUT"}),
            request: run.request.into(),
            deadline: run.deadline,
            cancel: run.cancel.clone(),
            started: AtomicBool::new(false),
            done: false,
            force: false,
            action: "flow_failure",
        }
    }
    pub(super) fn node(run: &Run<'_>, page: &Value, node: &Value, page_version: &Value) -> Self {
        let mut registration = Self::new(run, page, &Value::Null, Value::Null);
        registration.action = "node_result";
        registration.input = json!({"page_id":page["id"],"page_version":page_version,"sha256":node["sha256"],"epoch":node["epoch"],"formal_trial":page["_node_formal_trial"]==true,
            "result":{"status":"error","error":{"code":"REQUEST_TIMEOUT"},"request_id":run.request,"finished_at":chrono::Utc::now()}});
        registration
    }
    pub(super) fn started(&self) -> &AtomicBool {
        &self.started
    }
    pub(super) fn finish(&mut self) {
        self.done = true;
    }
    pub(super) fn fail(&mut self, error: &Error) {
        if self.action == "node_result"
            && matches!(self.snapshot.site_execution, SiteExecution::Business)
            && ["REQUEST_TIMEOUT", "STAGE_BUDGET_EXCEEDED", "CANCELLED"]
                .contains(&error.code.as_str())
        {
            self.done = true;
            return;
        }
        if [
            "UNAUTHORIZED",
            "SITE_ACCESS_REVOKED",
            "CAPACITY_EXHAUSTED",
            "SERVICE_UNAVAILABLE",
            "SITE_BROWSER_UNAVAILABLE",
            "SITE_SESSION_BUSY",
        ]
        .contains(&error.code.as_str())
            || error.code == "CANCELLED" && tokio::time::Instant::now() < self.deadline
        {
            self.done = true;
            return;
        }
        self.force = if [
            "REQUEST_TIMEOUT",
            "STAGE_BUDGET_EXCEEDED",
            "UPSTREAM_TIMEOUT",
            "CANCELLED",
        ]
        .contains(&error.code.as_str())
        {
            self.started.load(Ordering::Acquire)
        } else {
            true
        };
        self.input["code"] = json!(error.code);
        if self.action == "node_result" {
            self.input["result"]["failure_kind"] =
                json!(oas_domain::site_node::failure_kind(error));
            self.input["result"]["error"] = json!({"code":error.code});
            self.input["result"]["status"] = json!(if error.code == "SITE_LOGIN_REQUIRES_USER" {
                "requires_user"
            } else {
                "error"
            });
        }
    }
}
impl Drop for FailureRegistration {
    fn drop(&mut self) {
        let expired = tokio::time::Instant::now() >= self.deadline;
        // A caller's shorter project deadline is not evidence that a shared
        // script is broken. Author trials retain their full validation budget.
        if self.action == "node_result"
            && matches!(self.snapshot.site_execution, SiteExecution::Business)
            && expired
        {
            return;
        }
        if self.done
            || !self.force && !(expired && self.started.load(Ordering::Acquire))
            || self.cancel.is_cancelled() && !expired
        {
            return;
        }
        let (transport, scheduler, snapshot, input, request, action) = (
            self.transport.clone(),
            self.scheduler.clone(),
            self.snapshot.clone(),
            self.input.clone(),
            self.request.clone(),
            self.action,
        );
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move{
            let cancel=CancellationToken::new();let budget=Duration::from_secs(3);
            let outcome=tokio::time::timeout(budget,transport.site(SiteInvocation{background:true,dispatched:None,action,input:&input,
                snapshot:&snapshot,scheduler:&scheduler,request:&request,deadline:tokio::time::Instant::now()+budget,cancel:&cancel})).await;
            match outcome {Ok(Ok(_))=>{},Ok(Err(error))=>tracing::warn!(request_id=%request,code=%error.code,"Workflow repair registration failed"),Err(_)=>tracing::warn!(request_id=%request,"Workflow repair registration timed out")};
        });
        }
    }
}

impl Run<'_> {
    pub(super) async fn site_run_page(
        &self,
        page: &Value,
        parameters: &Value,
        constraints: &Value,
        question: &str,
        wait_close: bool,
    ) -> Result<Value> {
        if (page["node"].is_object() || page["_node_override"].is_object())
            && !(page["query_mode"] == "read" && page["target_url"].is_string())
        {
            return self
                .site_run_node(page, parameters, constraints, question, wait_close)
                .await;
        }
        let administration = matches!(
            self.snapshot.site_execution,
            SiteExecution::Administration { .. }
        );
        if page["target_url"].is_string()
            && page["query_mode"] == "read"
            && constraints.as_object().is_some_and(|c| c.is_empty())
        {
            let mut result = self
                .site_page_attempt(
                    page,
                    parameters,
                    constraints,
                    question,
                    PageExecution {
                        wait_close,
                        recipe: None,
                        learning_feedback: &Value::Null,
                        dispatched: None,
                    },
                )
                .await?;
            result["flow"] = json!({"mode":"direct_read","cache_hit":false,"attempts":0});
            return Ok(result);
        }
        let loaded = self
            .site_io("flow_load", &json!({"page_id":page["id"],"page":page,"parameters":parameters,"constraints":constraints}))
            .await?;
        let saved: Vec<_> = loaded["recipes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|r| {
                page["_flow_force"] != true
                    && site_flow::applicable(r, page, parameters, constraints)
            })
            .collect();
        let clock = self.query_context["current_time"]
            .as_str()
            .or_else(|| self.query_context["local_time"].as_str());
        let sample = json!({"query":question,"parameters":parameters,"constraints":constraints,"mode":page["query_mode"],"capability_id":page["capability_id"],"requested_outputs":page["requested_outputs"],"region":self.query_context["region"],"current_time":clock});
        if !administration {
            let mut registration = FailureRegistration::new(self, page, &loaded["version"], sample);
            let mut result = Err(site_flow::failed());
            for recipe in &saved {
                result = self
                    .site_page_attempt(
                        page,
                        parameters,
                        constraints,
                        question,
                        PageExecution {
                            wait_close,
                            recipe: Some(recipe),
                            learning_feedback: &Value::Null,
                            dispatched: Some(&registration.started),
                        },
                    )
                    .await;
                if result.is_ok() || result.as_ref().is_err_and(site_flow::terminal) {
                    break;
                }
            }
            return match result {
                Ok(mut result) => {
                    registration.done = true;
                    result["flow"] =
                        json!({"cache_hit":true,"version":loaded["version"],"attempts":0});
                    Ok(result)
                }
                Err(error) => {
                    registration.fail(&error);
                    self.site_note(json!({"workflow_repair_scheduled":!registration.done,"page_id":page["id"]}));
                    Err(error)
                }
            };
        }
        let mut last = site_flow::failed();
        let mut feedback = Value::Null;
        let mut rejected = std::collections::BTreeSet::new();
        for attempt in 1..=site_flow::ATTEMPTS {
            self.site_note(json!({"workflow_attempt":attempt,"page_id":page["id"]}));
            let mut variants = saved.iter().copied();
            let mut cached = if attempt == 1 { variants.next() } else { None };
            let learned = loop {
                let outcome = self
                    .site_page_attempt(
                        page,
                        parameters,
                        constraints,
                        question,
                        PageExecution {
                            wait_close: true,
                            recipe: cached,
                            learning_feedback: &feedback,
                            dispatched: None,
                        },
                    )
                    .await;
                if let Some(recipe) = cached
                    && outcome.as_ref().is_err_and(|e| {
                        matches!(
                            e.code.as_str(),
                            "SITE_FLOW_INVALID"
                                | "SITE_CONDITION_MISMATCH"
                                | "SITE_RESULT_UNVERIFIED"
                                | "SITE_STALE_RESULT"
                        )
                    })
                {
                    rejected.insert(site_flow::program_id(recipe));
                    if let Some(next) = variants.next() {
                        cached = Some(next);
                        continue;
                    }
                }
                break outcome;
            };
            let result = match learned {
                Ok(mut result) if cached.is_some() => {
                    result["_flow_recipe"] = cached.cloned().unwrap();
                    Ok(result)
                }
                Ok(result) => {
                    let recipe = &result["_flow_recipe"];
                    if recipe.is_null() {
                        Err(site_flow::failed())
                    } else {
                        match self
                            .site_page_attempt(
                                page,
                                parameters,
                                constraints,
                                question,
                                PageExecution {
                                    wait_close: true,
                                    recipe: Some(recipe),
                                    learning_feedback: &Value::Null,
                                    dispatched: None,
                                },
                            )
                            .await
                        {
                            Ok(mut replay) => {
                                replay["_flow_recipe"] = recipe.clone();
                                Ok(replay)
                            }
                            Err(error) => Err(error),
                        }
                    }
                }
                Err(error) => Err(error),
            };
            match result {
                Ok(mut result) => {
                    result["flow"] = json!({"cache_hit":cached.is_some(),"version":loaded["version"],"attempts":attempt,"replay_verified":true});
                    if cached.is_none() && !rejected.is_empty() {
                        result["_superseded_programs"] = json!(rejected);
                    }
                    return Ok(result);
                }
                Err(error) => {
                    if oas_domain::sites::authentication_failure(&error.code)
                        && page["account_id"].is_string()
                    {
                        self.site_automatic_login(page).await?;
                    } else if site_flow::terminal(&error) {
                        return Err(error);
                    }
                    feedback = error.envelope(self.request, self.lang)["error"].clone();
                    last = error;
                    if attempt < site_flow::ATTEMPTS
                        && [
                            "SERVICE_UNAVAILABLE",
                            "SITE_BROWSER_UNAVAILABLE",
                            "SITE_SESSION_BUSY",
                            "UPSTREAM_UNAVAILABLE",
                            "UPSTREAM_TIMEOUT",
                        ]
                        .contains(&last.code.as_str())
                    {
                        self.site_note(json!({"page_id":page["id"],"workflow_retry_delay_ms":attempt*1000,"attempt":attempt,"reason":last.code}));
                        self.bounded(async {
                            tokio::time::sleep(Duration::from_secs(attempt as u64)).await;
                            Ok(())
                        })
                        .await?;
                    }
                }
            }
        }
        Err(last)
    }
}
