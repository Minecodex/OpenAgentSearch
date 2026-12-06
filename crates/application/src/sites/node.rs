use super::*;
use oas_domain::site_node;
use std::sync::atomic::{AtomicBool, Ordering};

struct InterpreterGuard(Arc<AtomicBool>);
impl Drop for InterpreterGuard {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}
struct Rpc {
    method: String,
    args: Value,
    reply: tokio::sync::oneshot::Sender<Result<Value>>,
}
struct NodeExecution<'a> {
    page: &'a Value,
    parameters: &'a Value,
    constraints: &'a Value,
    question: &'a str,
    source: &'a str,
    scope: &'a Value,
    call: &'a str,
}

impl Run<'_> {
    pub(super) async fn site_run_node(
        &self,
        page: &Value,
        parameters: &Value,
        constraints: &Value,
        question: &str,
        wait_close: bool,
    ) -> Result<Value> {
        site_node::validate_input(page, parameters)?;
        let loaded = if page["_node_override"].is_object() {
            json!({"node":page["_node_override"],"page_version":page["version"]})
        } else {
            self.site_io("node_load", &json!({"page_id":page["id"]}))
                .await?
        };
        let node = &loaded["node"];
        if page["_node_expected_epoch"].is_number() && page["_node_expected_epoch"] != node["epoch"]
        {
            return Err(sites::conflict());
        }
        if loaded["page_version"] != page["version"] {
            return Err(sites::conflict());
        }
        let source = node["source"]
            .as_str()
            .ok_or_else(|| site_node::failure("SITE_NODE_REQUIRED"))?
            .to_owned();
        let (span,started)=self.begin("site_query",json!({"page_id":page["id"],"title":page["name"],"fields":page["fields"],"parameters":parameters,"constraints":constraints,"node_sha256":node["sha256"]}));
        let call = id();
        if let Some(detail) = self.journal.lock().unwrap().span(&span) {
            detail["diagnostics"]["call_id"] = json!(call);
            detail["diagnostics"]["workflow_execution"] = json!("script");
            detail["diagnostics"]["node_sha256"] = node["sha256"].clone();
        }
        let mut registration =
            super::flows::FailureRegistration::node(self, page, node, &loaded["page_version"]);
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
            record["sent"] = json!(false);
            self.journal.lock().unwrap().add_call(record);
        }
        let mut execution = self
            .node_attempt(
                NodeExecution {
                    page,
                    parameters,
                    constraints,
                    question,
                    source: &source,
                    scope: &node["description"],
                    call: &call,
                },
                wait_close,
                registration.started(),
            )
            .await;
        if let Ok(value) = &mut execution {
            value["node"]["sha256"] = node["sha256"].clone();
            value["constraints"] = constraints.clone();
        }
        if page["_node_debug"] == true
            || execution
                .as_ref()
                .is_err_and(|e| e.details["phase"] == "collection")
        {
            registration.finish();
        } else if let Err(error) = &execution {
            registration.fail(error);
        }
        let summary = match &execution {
            Ok(value) => {
                json!({"status":value["node"]["status"],"contract":"valid","business":value["result"]["validation"]["business"],"sha256":node["sha256"],"request_id":self.request,"finished_at":chrono::Utc::now()})
            }
            Err(error) => {
                json!({"status":if error.code=="SITE_LOGIN_REQUIRES_USER"{"requires_user"}else{"error"},"error":{"code":error.code},"details":error.details,"sha256":node["sha256"],"request_id":self.request,"finished_at":chrono::Utc::now()})
            }
        };
        self.end(
            &span,
            if execution.is_ok() {
                "success"
            } else {
                "error"
            },
            summary.clone(),
            started,
        );
        if let Some(record) = self.journal.lock().unwrap().call(&call) {
            record["status"] = json!(if execution.is_ok() {
                "success"
            } else {
                "error"
            });
            record["finished_at"] = json!(chrono::Utc::now());
            record["execution_ms"] = json!(started.elapsed().as_millis() as u64);
            if let Err(error) = &execution {
                record["error_code"] = json!(error.code);
            }
        }
        if page["_node_override"].is_object() {
            registration.finish();
        }
        if !page["_node_override"].is_object() && page["_node_debug"] != true && execution.is_ok() {
            self.site_io("node_result",&json!({"page_id":page["id"],"page_version":loaded["page_version"],"sha256":node["sha256"],"epoch":node["epoch"],"formal_trial":page["_node_formal_trial"]==true,"result":summary})).await?;
            registration.finish();
        }
        execution
    }

    async fn node_attempt(
        &self,
        context: NodeExecution<'_>,
        wait_close: bool,
        dispatched: &AtomicBool,
    ) -> Result<Value> {
        let NodeExecution {
            page,
            parameters,
            constraints,
            question,
            source,
            scope,
            call,
        } = context;
        self.site_note(json!({"page_id":page["id"],"node_phase":"opening"}));
        let opened = self
            .site_io("open", &json!({"page_id":page["id"],"manual":false}))
            .await?;
        let handle = opened["handle"].clone();
        dispatched.store(true, Ordering::Release);
        self.site_register_access(&handle);
        if let Some(record) = self.journal.lock().unwrap().call(call) {
            record["sent"] = json!(true);
            record["browser_job"] = handle["diagnostics"].clone();
        }
        let mut guard = BrowserGuard::new(self, handle.clone());
        if handle["page_version"] != page["version"] {
            return Err(sites::conflict());
        }
        if opened["observation"]["human_challenge"].is_string() {
            return Err(oas_domain::site_flow::human_required());
        }
        self.site_check_identity(&handle).await?;
        self.site_note(
            json!({"page_id":page["id"],"node_phase":"executing","node_job":handle["diagnostics"]}),
        );
        let (tx, mut rx) = tokio::sync::mpsc::channel::<Rpc>(1);
        let interrupted = Arc::new(AtomicBool::new(false));
        let _interpreter_guard = InterpreterGuard(interrupted.clone());
        let source = source.to_owned();
        let input = parameters.clone();
        let deadline = std::time::Instant::now()
            + self
                .deadline
                .saturating_duration_since(tokio::time::Instant::now());
        let mut execution = tokio::task::spawn_blocking(move || {
            site_node::execute(
                &source,
                input,
                deadline,
                interrupted,
                move |method, args| {
                    let (reply, receive) = tokio::sync::oneshot::channel();
                    tx.blocking_send(Rpc {
                        method: method.into(),
                        args,
                        reply,
                    })
                    .map_err(|_| Error::cancelled())?;
                    receive.blocking_recv().map_err(|_| Error::cancelled())?
                },
            )
        });
        let mut actions = Vec::new();
        let mut operations = 0;
        let mut last_receipt = Value::Null;
        let outcome: Result<Value> = loop {
            tokio::select! {
                result=&mut execution=>break result.map_err(|_|site_node::failure("SITE_NODE_EXECUTION_FAILED")).and_then(|result|result),
                Some(rpc)=rx.recv()=>{
                    operations+=1;
                    if operations>site_node::OPERATION_LIMIT {break Err(site_node::failure("SITE_NODE_LIMIT"));}
                    let at=std::time::Instant::now();
                    if rpc.method!="_pure"{self.site_note(json!({"page_id":page["id"],"node_pending":{"method":rpc.method,"args":rpc.args}}));}
                    let result=self.site_command(&handle,"node_op",json!({"method":rpc.method,"args":rpc.args})).await;
                    if rpc.method!="_pure"{
                        let control=result.as_ref().ok().and_then(|v|v.get("control")).cloned();
                        let action=json!({"method":rpc.method,"args":rpc.args,"elapsed_ms":at.elapsed().as_millis() as u64,
                            "control":control,"actual_value":result.as_ref().ok().map(|v|v["actual_value"].clone()),
                            "value_matches":result.as_ref().ok().map(|v|v["value_matches"].clone()),"url":result.as_ref().ok().map(|v|v["url"].clone()),
                            "error":result.as_ref().err().map(|e|&e.code)});
                        self.site_note(json!({"page_id":page["id"],"node_action":action}));
                        actions.push(action);
                        if ["goto","click","submit","waitFor"].contains(&rpc.method.as_str())&&tokio::time::Instant::now()<self.deadline&&!self.cancel.is_cancelled()
                            && let Ok(receipt)=self.site_command(&handle,"node_op",json!({"method":"_receipt","args":[]})).await {
                                self.site_note(json!({"page_id":page["id"],"node_network":receipt["network"]}));last_receipt=receipt;
                        }
                    }
                    if result.as_ref().is_err_and(|e|e.code=="SITE_LOGIN_REQUIRES_USER"){break Err(oas_domain::site_flow::human_required());}
                    let _=rpc.reply.send(result);
                },
                _=self.cancel.cancelled()=>break Err(Error::cancelled()),
                _=tokio::time::sleep_until(self.deadline)=>break Err(Error::timeout())
            }
        };
        let receipt = if tokio::time::Instant::now() < self.deadline && !self.cancel.is_cancelled()
        {
            self.site_command(&handle, "node_op", json!({"method":"_receipt","args":[]}))
                .await
                .unwrap_or(last_receipt)
        } else {
            last_receipt
        };
        self.site_note(json!({"page_id":page["id"],"node_output":outcome.as_ref().ok(),"actions":actions,"network":receipt["network"]}));
        let output = outcome.map_err(|mut error| {
            let mut details = *error.details;
            if !details.is_object() {
                details = json!({"cause":details});
            }
            details["actions"] = json!(actions);
            details["network"] = receipt["network"].clone();
            error.details = Box::new(details);
            error
        })?;
        if matches!(output["status"].as_str(), Some("error" | "requires_user")) {
            let mut error = if output["status"] == "requires_user" {
                oas_domain::site_flow::human_required()
            } else {
                site_node::failure("SITE_NODE_EXECUTION_FAILED")
            };
            error.details = Box::new(
                json!({"node_error":output["error"],"diagnostics":output["diagnostics"],"actions":actions,"network":receipt["network"]}),
            );
            return Err(error);
        }
        let super::collection::NodeCollected { result, archive } = self
            .site_collect_node(
                &handle,
                super::collection::NodeCollection {
                    page,
                    parameters,
                    constraints,
                    question,
                    scope,
                    call,
                    actions: &actions,
                    receipt: &receipt,
                },
            )
            .await
            .map_err(|mut error| {
                if !error.details.is_object() {
                    error.details = Box::new(json!({}));
                }
                error.details["phase"] = json!("collection");
                error
            })?;
        self.site_check_identity(&handle).await?;
        self.site_material(call, page, &result, archive);
        self.site_validate_access(true).await?;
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
        Ok(
            json!({"page_id":page["id"],"parameters":parameters,"constraints":constraints,"verified":page["_node_debug"]!=true,"result":result,"call_id":call,"actions":actions,"network":receipt["network"],
            "node":{"status":output["status"],"contract_valid":true,"business_validation":if page["_node_debug"]==true{"not_assessed"}else{"platform_model"},"diagnostics":output["diagnostics"]},"browser_job":handle["diagnostics"]}),
        )
    }
}
