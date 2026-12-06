use super::*;
use crate::{SiteInvocation, engine::Run};
use oas_domain::Error;

struct Planner {
    enabled: bool,
    dual: bool,
    builtin: bool,
    protected: bool,
    replies: Vec<Value>,
    plans: Mutex<Vec<Value>>,
    opens: std::sync::atomic::AtomicUsize,
}

#[async_trait]
impl Transport for Planner {
    async fn site(&self, call: SiteInvocation<'_>) -> Result<Value> {
        match call.action {
            "catalog" => {
                let mut catalog = json!({"categories":[{"id":"weather","name":"Forecast"}],"pages":[{
                    "id":"forecast","category_id":"weather","name":"Forecast","enabled":self.enabled,
                    "protected":self.protected,"account_id":if self.protected{json!("private-account")}else{Value::Null},"node":if self.builtin{json!({"builtin":true})}else{Value::Null},
                    "fields":[{"key":"days","label":"Days","type":"number","required":true}]
                }]});
                if self.dual {
                    catalog["categories"]
                        .as_array_mut()
                        .unwrap()
                        .push(json!({"id":"project-weather","name":"Forecast"}));
                    let mut page = catalog["pages"][0].clone();
                    page["category_id"] = json!("project-weather");
                    page["id"] = json!("project-forecast");
                    catalog["pages"].as_array_mut().unwrap().push(page);
                }
                Ok(catalog)
            }
            "geo" | "authorize" => Ok(json!({})),
            "flow_load" => Ok(test_workflow(call.input)),
            "flow_failure" => Ok(json!({"queued":false})),
            "open" => {
                self.opens.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                Err(oas_domain::sites::failed("SITE_BROWSER_UNAVAILABLE"))
            }
            _ => panic!("unexpected site call {}", call.action),
        }
    }
    async fn validate(&self, _: &Endpoint) -> Result<()> {
        Ok(())
    }
    async fn invoke(&self, call: Invocation<'_>) -> Result<Value> {
        call.dispatch.sent()?;
        match call.task {
            "site_understand" => Ok(
                json!({"category_ids":if self.dual {json!(["weather","project-weather"])} else {json!(["weather"])},"targets":[{
                    "location":"","country":"","country_explicit":false,"location_kind":"place","question":"Forecast","constraints":{}
                }]}),
            ),
            "site_plan" => {
                let mut calls = self.plans.lock().unwrap();
                calls.push(call.prepared.input.clone());
                Ok(self.replies[calls.len() - 1].clone())
            }
            task => panic!("unexpected model task {task}"),
        }
    }
    async fn open_browser(&self, _: BrowserOpen<'_>) -> Result<Value> {
        unreachable!()
    }
    async fn close_browser(&self, _: &Value) -> Result<()> {
        Ok(())
    }
    async fn risk(&self, _: &str, _: i64) -> Result<()> {
        Ok(())
    }
}

fn plan(queries: Vec<Value>) -> Value {
    let reason = if queries.is_empty() {
        "Missing a required number of days"
    } else {
        "Supports a forecast"
    };
    json!({"pages":[{"page_id":"forecast","applicable":!queries.is_empty(),"queries":queries,"reason":reason}]})
}
fn group(params: Value, constraints: Value) -> Value {
    json!({"parameters":params,"constraints":constraints})
}
fn test_workflow(input: &Value) -> Value {
    let page = &input["page"];
    json!({"version":1,"recipes":[{"version":1,"definition":oas_domain::site_flow::definition(page),"mode":page["query_mode"],
        "parameter_keys":input["parameters"].as_object().map(|m|m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default(),
        "constraint_keys":input["constraints"].as_object().map(|m|m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default(),"requested_outputs":page["requested_outputs"],
        "steps":[],"facts":input["constraints"].as_object().into_iter().flatten().map(|(field,_)|json!({"field":field,"target":{"path":"main","tag":"main"}})).collect::<Vec<_>>(),"content":[{"path":"main","tag":"main"}]}]})
}
#[derive(Default)]
struct DocumentSource {
    twin: bool,
    delayed_delivery: bool,
    delivery_checked: std::sync::atomic::AtomicBool,
}
#[async_trait]
impl Transport for DocumentSource {
    async fn validate(&self, _: &Endpoint) -> Result<()> {
        Ok(())
    }
    async fn invoke(&self, call: Invocation<'_>) -> Result<Value> {
        call.dispatch.sent()?;
        if self.twin {
            match call.task {
                "site_understand" => {
                    return Ok(
                        json!({"category_ids":["public","private"],"targets":[{"country":"","country_explicit":false,"location":"","location_kind":"place","question":"Reports from York","constraints":{"city":"York"}}]}),
                    );
                }
                "site_plan" => {
                    let groups = call.prepared.input["pages"].as_array().unwrap().iter().map(|page|
                        json!({"page_id":page["id"],"applicable":true,"queries":[{"mode":"read","parameters":{},"constraints":{"city":"York"}}]})).collect::<Vec<_>>();
                    return Ok(json!({"pages":groups}));
                }
                "site_step" => {
                    return Ok(
                        json!({"action":{"action":"finish"},"facts":[{"field":"city","value":"York","ref":"doc:1"}],"content_refs":["doc:1"],"empty":false}),
                    );
                }
                task => panic!("unexpected model task {task}"),
            }
        }
        assert_eq!(call.task, "site_step");
        Ok(json!({"action":{"action":"finish"},"facts":[],"content_refs":["doc:1"],"empty":false}))
    }
    async fn site(&self, call: SiteInvocation<'_>) -> Result<Value> {
        if self.delayed_delivery {
            if call.action == "open" && call.input["page_id"] == "private-page" {
                tokio::time::sleep_until(call.deadline).await;
                return Err(Error::timeout());
            }
            if call.action == "authorize"
                && call.input["access"]
                    .as_array()
                    .is_some_and(|a| !a.is_empty())
            {
                self.delivery_checked
                    .store(true, std::sync::atomic::Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(350)).await;
            }
        }
        let url = "https://example.org/weather";
        Ok(match call.action {
            "flow_load" => test_workflow(call.input),
            "flow_failure" | "flow_block" => json!({"queued":false}),
            "flow_publish" => json!({"state":"ready","version":1}),
            "catalog" if self.twin => {
                json!({"categories":[{"id":"public","name":"Report"},{"id":"private","name":"Report"}],
                "pages":(["public","private"].map(|scope|json!({"id":format!("{scope}-page"),"category_id":scope,"name":scope,"enabled":true,"url":url,"account_id":scope,"protected":true,"version":1,"fields":[]})))})
            }
            "open" if self.twin => {
                json!({"handle":{"page_id":call.input["page_id"],"page_version":1,"url":url},"observation":{"document_id":"doc","url":url,"controls":[],"results":[{"ref":"doc:1","text":"York","locator":{"path":"main","tag":"main"}}]}})
            }
            "verify" if self.twin => {
                let body = format!(
                    "York report from {}",
                    call.input["handle"]["page_id"].as_str().unwrap()
                );
                json!({"document_id":"doc","verified":true,"url":url,"body":body,"media_type":"text/plain","_archive":{
                    "archive_body":format!("<main>{body}</main>"),"layout":{"state":"complete","srcdoc":format!("<main>{body}</main>"),"missing_resource_count":0}}})
            }
            "geo" if self.twin => json!({}),
            "catalog" => {
                json!({"pages":[{"id":"forecast","name":"Weather","enabled":true,"url":url,"protected":true,"version":1,"fields":[{"key":"city","label":"City","type":"text","required":false}]}]})
            }
            "open" => {
                json!({"handle":{"page_id":"forecast","page_version":1,"url":url},"observation":{"document_id":"doc","url":url,"controls":[],"results":[{"ref":"doc:1","text":"Selected result","locator":{"path":"main","tag":"main"}}]}})
            }
            "verify" => {
                let full = call.input["input"]["full_read"] == true;
                json!({"document_id":"doc","verified":true,"url":url,"final_url":url,"body":if full {"The complete single URL article."} else {"Selected result"},"media_type":"text/plain","_archive":{"reason":"site_archive_budget"}})
            }
            "act" => json!({"accepted":true}),
            "observe" => {
                json!({"url":"https://example.org/weather?code=auth-canary#private","source_status":200,"auth_wall":false})
            }
            "identity" => {
                json!({"url":"https://example.org/weather?code=auth-canary#private","expected":"member","selector":"#user"})
            }
            "article" => {
                assert_eq!(
                    call.request, "tokenized-login",
                    "only manual login confirms its readable target separately"
                );
                json!({"document_id":"doc","body":"Signed in."})
            }
            "close" => {
                assert!(
                    !call.input["input"]["identity"]
                        .to_string()
                        .contains("auth-canary"),
                    "login snapshot must omit URL query and fragment"
                );
                json!({})
            }
            "authorize" | "cancel" | "geo_aliases" => json!({}),
            op => panic!("unexpected site request {op}"),
        })
    }
    async fn open_browser(&self, _: BrowserOpen<'_>) -> Result<Value> {
        unreachable!()
    }
    async fn close_browser(&self, _: &Value) -> Result<()> {
        Ok(())
    }
    async fn risk(&self, _: &str, _: i64) -> Result<()> {
        Ok(())
    }
}
#[tokio::test]
async fn the_verified_identity_keeps_only_the_target_origin_and_path_in_persisted_results() {
    let engine = Engine {
        transport: Arc::new(DocumentSource {
            twin: false,
            ..Default::default()
        }),
        scheduler: Scheduler::default(),
        cache: None,
        background: false,
    };
    let ctx = ExecutionContext {
        request_id: "tokenized-login".into(),
        ui_language: "en".into(),
        cancel: CancellationToken::new(),
        deadline: tokio::time::Instant::now() + Duration::from_secs(3),
    };
    let login = engine
        .site_task(
            "login_finish",
            json!({"handle":{"url":"https://example.org/weather"},"expected_identity":"member"}),
            snapshot(),
            ctx,
        )
        .await;
    assert_eq!(
        login.response["data"]["identity"]["url"],
        "https://example.org/weather"
    );
    assert!(!login.response.to_string().contains("auth-canary"));
}
#[tokio::test]
async fn explicit_empty_trial_still_requires_submission_and_content_reads_the_full_url() {
    let engine = Engine {
        transport: Arc::new(DocumentSource {
            twin: false,
            ..Default::default()
        }),
        scheduler: Scheduler::default(),
        cache: None,
        background: false,
    };
    let mut snap = snapshot();
    snap.project.body_limit = 16;
    snap.project.summary_snippets_only = true;
    snap.endpoints
        .iter_mut()
        .find(|e| e.kind == "reader")
        .unwrap()
        .id = oas_domain::BROWSER_READER.into();
    let context = || ExecutionContext {
        request_id: "empty-trial".into(),
        ui_language: "en".into(),
        cancel: CancellationToken::new(),
        deadline: tokio::time::Instant::now() + Duration::from_secs(5),
    };
    let trial = engine
        .site_task(
            "trial",
            json!({"page_id":"forecast","parameters":{},"query":"Forecast"}),
            {
                let mut admin = snap.clone();
                admin.site_execution =
                    oas_domain::SiteExecution::Administration { project_id: None };
                admin
            },
            context(),
        )
        .await;
    assert_eq!(
        trial.response["error"]["code"], "SITE_MODEL_INVALID",
        "{}",
        trial.response
    );
    let ctx = context();
    let mut run = Run::new(&engine, &snap, &ctx);
    let command =
        serde_json::from_value(json!({"url":"https://example.org/weather","max_chars":100}))
            .unwrap();
    let content = run.execute("content", &command).await.unwrap();
    assert_eq!(content["data"]["text"], "The complete single URL article.");
    assert!(!content.to_string().contains("_archive"));
    let site_call = run
        .journal
        .lock()
        .unwrap()
        .materials
        .iter()
        .find(|m| m["kind"] == "webpage")
        .unwrap()["call_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let hit = serde_json::from_value(json!({"title":"Forecast","snippet":"Rain*fall is strong","url":"https://example.org/weather","call_id":site_call})).unwrap();
    let projected = run
        .source(
            0,
            &hit,
            &json!({"source_id":"s1","candidate_id":"c1"}),
            None,
            &command,
            false,
        )
        .await
        .unwrap()
        .source
        .unwrap();
    assert_eq!(projected["segments"][0]["text"], "Forecast\n\nRain*");
    let journal = run.journal.lock().unwrap();
    let pages: Vec<_> = journal
        .materials
        .iter()
        .filter(|m| m["kind"] == "webpage")
        .collect();
    assert_eq!(pages.len(), 2);
    assert_eq!(pages[0]["material_role"], "site_result");
    assert_eq!(pages[0]["state"], "incomplete");
    assert!(pages[0].get("layout_state").is_none());
    assert_eq!(pages[0]["reason"], "site_archive_budget");
    assert_eq!(pages[0]["markdown"], "The complete single URL article.");
    assert_eq!(pages[1]["call_id"], pages[0]["call_id"]);
    assert_eq!(pages[1]["material_role"], "source_projection");
    assert_eq!(pages[1]["source_id"], "s1");
    assert_eq!(pages[1]["markdown"], "Forecast\n\nRain\\*");
    assert_eq!(pages[1]["body"], pages[1]["markdown"]);
    assert_eq!(pages[1]["text"], projected["segments"][0]["text"]);
    assert_eq!(pages[1]["lengths"]["markdown"]["retained"], 16);
}
async fn route(enabled: bool, model: bool, replies: Vec<Value>) -> (Result<bool>, Arc<Planner>) {
    route_categories(enabled, model, replies, false).await
}
async fn route_categories(
    enabled: bool,
    model: bool,
    replies: Vec<Value>,
    dual: bool,
) -> (Result<bool>, Arc<Planner>) {
    let transport = Arc::new(Planner {
        enabled,
        dual,
        builtin: false,
        protected: false,
        replies,
        plans: Mutex::new(vec![]),
        opens: Default::default(),
    });
    let engine = Engine {
        transport: transport.clone(),
        cache: None,
        background: false,
        scheduler: Scheduler::default(),
    };
    let mut snap = snapshot();
    if !model {
        snap.project.model_endpoint_id = None;
    }
    let context = ExecutionContext {
        request_id: "site-routing".into(),
        ui_language: "en".into(),
        cancel: CancellationToken::new(),
        deadline: tokio::time::Instant::now() + Duration::from_secs(5),
    };
    let mut run = Run::new(&engine, &snap, &context);
    let command: Command = serde_json::from_value(json!({"query":"Forecast","count":1})).unwrap();
    let outcome = run.site_search(&command).await.map(|r| r.is_some());
    (outcome, transport)
}
#[tokio::test]
async fn invalid_groups_trigger_one_whole_plan_correction() {
    for malformed in [json!({}), json!({"days":"2"}), json!({"days":2,"other":1})] {
        let good = group(json!({"days":1}), json!({"place":"Beijing"}));
        let bad = group(malformed, json!({"place":"Tokyo"}));
        let repaired = group(json!({"days":2}), json!({"place":"Tokyo"}));
        let (result, transport) = route(
            true,
            true,
            vec![plan(vec![good.clone(), bad]), plan(vec![good, repaired])],
        )
        .await;
        assert_eq!(transport.plans.lock().unwrap().len(), 2);
        assert_eq!(transport.opens.load(std::sync::atomic::Ordering::SeqCst), 2);
        assert_eq!(result.unwrap_err().code, "SITE_BROWSER_UNAVAILABLE");
    }
}
#[tokio::test]
async fn repeated_invalid_output_never_becomes_ordinary_search() {
    let invalid = plan(vec![group(json!({}), json!({"city":"Tokyo"}))]);
    let (result, transport) = route(true, true, vec![invalid.clone(), invalid]).await;
    assert_eq!(
        result.map_err(|e: Error| e.code),
        Err("SITE_MODEL_INVALID".into())
    );
    assert_eq!(transport.plans.lock().unwrap().len(), 2);
    let (result, _) = route(true, true, vec![plan(vec![])]).await;
    assert!(!result.unwrap());
}
#[tokio::test]
async fn enabled_pages_require_a_configured_model() {
    assert_eq!(
        route(true, false, vec![]).await.0.unwrap_err().code,
        "MODEL_NOT_CONFIGURED"
    );
    assert!(!route(false, false, vec![]).await.0.unwrap());
}

#[tokio::test]
async fn only_anonymous_builtins_allow_ordinary_search_without_a_model() {
    for protected in [false, true] {
        let transport = Arc::new(Planner {
            enabled: true,
            dual: false,
            builtin: true,
            protected,
            replies: vec![],
            plans: Mutex::new(vec![]),
            opens: Default::default(),
        });
        let engine = Engine {
            transport,
            cache: None,
            background: false,
            scheduler: Scheduler::default(),
        };
        let mut snap = snapshot();
        snap.project.model_endpoint_id = None;
        let ctx = ExecutionContext {
            request_id: "builtin-model-fallback".into(),
            ui_language: "en".into(),
            cancel: CancellationToken::new(),
            deadline: tokio::time::Instant::now() + Duration::from_secs(5),
        };
        let mut run = Run::new(&engine, &snap, &ctx);
        let command: Command =
            serde_json::from_value(json!({"query":"Forecast","count":1})).unwrap();
        let result = run.site_search(&command).await;
        if protected {
            assert_eq!(result.err().unwrap().code, "MODEL_NOT_CONFIGURED");
        } else {
            assert!(result.unwrap().is_none());
        }
    }
}
#[tokio::test]
async fn direct_read_is_explicit_and_preserves_required_query_fields() {
    let read = json!({"mode":"read","parameters":{},"constraints":{"city":"York"}});
    let direct = plan(vec![read]);
    let (result, transport) = route(true, true, vec![direct.clone(), direct]).await;
    assert_eq!(result.unwrap_err().code, "SITE_BROWSER_UNAVAILABLE");
    assert_eq!(transport.plans.lock().unwrap().len(), 1);
    for bad in [
        json!({"mode":"query","parameters":{},"constraints":{"city":"York"}}),
        json!({"mode":"read","parameters":{"days":1},"constraints":{"city":"York"}}),
        json!({"mode":"read","parameters":{},"constraints":{}}),
        json!({"mode":"any","parameters":{"days":1},"constraints":{"city":"York"}}),
    ] {
        let replay = plan(vec![bad]);
        let (result, transport) = route(true, true, vec![replay.clone(), replay]).await;
        assert_eq!(result.unwrap_err().code, "SITE_MODEL_INVALID");
        assert_eq!(transport.opens.load(std::sync::atomic::Ordering::SeqCst), 0);
    }
}
#[tokio::test]
async fn inapplicable_pages_require_an_explicit_reason_before_ordinary_fallback() {
    for reason in [None, Some(json!("   "))] {
        let mut invalid = plan(vec![]);
        let fields = invalid["pages"][0].as_object_mut().unwrap();
        fields.remove("reason");
        if let Some(reason) = reason {
            fields.insert("reason".into(), reason);
        }
        let (result, transport) = route(true, true, vec![invalid.clone(), invalid]).await;
        assert_eq!(result.unwrap_err().code, "SITE_MODEL_INVALID");
        assert_eq!(transport.plans.lock().unwrap().len(), 2);
    }
    let invalid = plan(vec![group(json!({}), json!({"place":"York"}))]);
    let (result, transport) = route(true, true, vec![invalid, plan(vec![])]).await;
    assert!(!result.unwrap());
    assert_eq!(transport.plans.lock().unwrap().len(), 2);
}
#[tokio::test]
async fn reordered_constraints_schedule_one_browser_for_the_same_query() {
    let queries = [
        json!({"city":"Tokyo","date":"today"}),
        json!({"date":"today","city":"Tokyo"}),
        json!({"date":"tomorrow","city":"Tokyo"}),
    ]
    .into_iter()
    .map(|c| group(json!({"days":1}), c))
    .collect();
    let (_, transport) = route(true, true, vec![plan(queries)]).await;
    assert_eq!(transport.opens.load(std::sync::atomic::Ordering::SeqCst), 2);
}
#[tokio::test]
async fn a_corrected_plan_preserves_every_previously_valid_group() {
    let valid = group(json!({"days":1}), json!({"city":"York"}));
    let invalid = group(json!({"days":"2"}), json!({"city":"Bath"}));
    let fixed = group(json!({"days":2}), json!({"city":"Bath"}));
    for corrected in [plan(vec![fixed]), plan(vec![])] {
        let first = plan(vec![valid.clone(), invalid.clone()]);
        let (result, transport) = route(true, true, vec![first, corrected]).await;
        assert_eq!(result.unwrap_err().code, "SITE_MODEL_INVALID");
        assert_eq!(transport.opens.load(std::sync::atomic::Ordering::SeqCst), 0);
        let calls = transport.plans.lock().unwrap();
        assert_eq!(
            calls[1]["_correction"]["retain_groups"][0]["parameters"]["days"],
            1
        );
    }
}

#[tokio::test]
async fn all_matching_same_name_categories_reach_page_planning() {
    let mut response = plan(vec![group(json!({"days":1}), json!({"place":"York"}))]);
    let mut second = response["pages"][0].clone();
    second["page_id"] = json!("project-forecast");
    response["pages"].as_array_mut().unwrap().push(second);
    let (_, transport) = route_categories(true, true, vec![response], true).await;
    assert_eq!(transport.opens.load(std::sync::atomic::Ordering::SeqCst), 2);
}

#[tokio::test]
async fn same_url_from_distinct_accounts_keeps_both_business_list_items() {
    let engine = Engine {
        transport: Arc::new(DocumentSource {
            twin: true,
            ..Default::default()
        }),
        scheduler: Scheduler::default(),
        cache: None,
        background: false,
    };
    let ctx = ExecutionContext {
        request_id: "two-accounts".into(),
        ui_language: "en".into(),
        cancel: CancellationToken::new(),
        deadline: tokio::time::Instant::now() + Duration::from_secs(5),
    };
    let snap = snapshot();
    let trial = engine
        .site_task(
            "trial",
            json!({"page_id":"public-page","query":"Reports from York"}),
            {
                let mut admin = snap.clone();
                admin.site_execution =
                    oas_domain::SiteExecution::Administration { project_id: None };
                admin
            },
            ExecutionContext {
                request_id: "trial-replay".into(),
                ui_language: "en".into(),
                cancel: CancellationToken::new(),
                deadline: tokio::time::Instant::now() + Duration::from_secs(5),
            },
        )
        .await;
    assert_eq!(
        trial.response["data"]["verified"], true,
        "{}",
        trial.response
    );
    assert!(!trial.response.to_string().contains("_archive"));
    let material = trial
        .materials
        .iter()
        .find(|m| m["kind"] == "webpage")
        .unwrap();
    assert_eq!(material["text"], "York report from public-page");
    assert_eq!(material["call_id"], trial.response["data"]["call_id"]);
    let mut run = Run::new(&engine, &snap, &ctx);
    let command: Command =
        serde_json::from_value(json!({"query":"Reports from York","count":5})).unwrap();
    let reply = run.execute("list", &command).await.unwrap();
    let items = reply["data"]["items"].as_array().unwrap();
    assert_eq!(items.len(), 2, "{reply}");
    assert!(
        items[0]["snippet"]
            .as_str()
            .unwrap()
            .contains("public-page")
    );
    assert!(
        items[1]["snippet"]
            .as_str()
            .unwrap()
            .contains("private-page")
    );
    assert!(!reply.to_string().contains("_archive"));
    let journal = run.journal.lock().unwrap();
    assert!(!journal.evidence.to_string().contains("_archive"));
    let pages: Vec<_> = journal
        .materials
        .iter()
        .filter(|m| m["kind"] == "webpage")
        .collect();
    assert_eq!(pages.len(), 2);
    assert_ne!(pages[0]["call_id"], pages[1]["call_id"]);
    for material in pages {
        assert_eq!(material["media_type"], "text/html");
        assert!(
            material["body"]
                .as_str()
                .unwrap()
                .contains(material["text"].as_str().unwrap())
        );
        assert_eq!(material["_layout"]["srcdoc"], material["body"]);
        assert!(
            journal
                .spans
                .iter()
                .any(|s| s["span"]["stage"] == "site_query"
                    && s["diagnostics"]["call_id"] == material["call_id"])
        );
    }
}

#[tokio::test]
async fn worker_deadlines_keep_local_scope_and_caller_cancellation_remains_terminal() {
    let engine = Engine {
        transport: Arc::new(DocumentSource::default()),
        scheduler: Scheduler::default(),
        cache: None,
        background: false,
    };
    let snap = snapshot();
    let context = ExecutionContext {
        request_id: "deadline-scope".into(),
        ui_language: "en".into(),
        cancel: CancellationToken::new(),
        deadline: tokio::time::Instant::now() + Duration::from_secs(5),
    };
    let run = Run::new(&engine, &snap, &context);
    assert_eq!(
        run.bounded(async { Err::<(), _>(Error::timeout()) })
            .await
            .unwrap_err()
            .code,
        "DEADLINE_EXCEEDED"
    );
    let mut child = run.fork();
    child.deadline -= Duration::from_secs(1);
    assert_eq!(
        child
            .bounded(async { Err::<(), _>(Error::timeout()) })
            .await
            .unwrap_err()
            .code,
        "STAGE_BUDGET_EXCEEDED"
    );
    child.cancel.cancel();
    assert_eq!(
        child.bounded(async { Ok(()) }).await.unwrap_err().code,
        "CANCELLED"
    );
}

#[tokio::test]
async fn an_unfinished_source_obeys_the_total_deadline_and_keeps_verified_sibling_evidence() {
    let transport = Arc::new(DocumentSource {
        twin: true,
        delayed_delivery: true,
        ..Default::default()
    });
    let engine = Engine {
        transport: transport.clone(),
        scheduler: Scheduler::default(),
        cache: None,
        background: false,
    };
    let mut snap = snapshot();
    snap.endpoints
        .iter_mut()
        .find(|e| e.kind == "reader")
        .unwrap()
        .id = oas_domain::BROWSER_READER.into();
    let command = serde_json::from_value(json!({"query":"Reports from York","count":2})).unwrap();
    let context = ExecutionContext {
        request_id: "partial-delivery".into(),
        ui_language: "en".into(),
        cancel: CancellationToken::new(),
        deadline: tokio::time::Instant::now() + Duration::from_secs(2),
    };
    let execution = engine.run("list", command, snap, context).await;
    assert!(
        transport
            .delivery_checked
            .load(std::sync::atomic::Ordering::SeqCst)
    );
    assert_eq!(
        execution.response["error"]["code"], "DEADLINE_EXCEEDED",
        "{}",
        execution.response
    );
    assert!(execution.response["data"].is_null());
    assert!(
        execution.evidence["sites"]
            .as_array()
            .unwrap()
            .iter()
            .any(|note| note["status"] == "complete" && note["result"]["verified"] == true)
    );
}
