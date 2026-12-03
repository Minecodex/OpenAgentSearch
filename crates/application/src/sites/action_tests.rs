use super::*;
use crate::{BrowserOpen, Invocation, Transport};
use async_trait::async_trait;
use oas_domain::Endpoint;
use oas_runtime::Scheduler;
use std::sync::Mutex;

#[derive(Default)]
struct State {
    value: String,
    changed: bool,
    submitted: bool,
    opens: usize,
    fills: usize,
    marks: usize,
    acts: usize,
    rejections: usize,
    verifications: usize,
    models: Vec<Value>,
}
impl State {
    fn view(&self) -> Value {
        let doc = if self.changed { "changed" } else { "doc" };
        json!({"document_id":doc,"url":"https://fixture.example/search","controls":[
            {"ref":format!("{doc}:input"),"name":"term","tag":"input","type":"text","value":self.value,"locator":{"path":"input","tag":"input"},"allowed_actions":["fill","submit"]},
            {"ref":format!("{doc}:submit"),"name":"search","tag":"button","type":"submit","label":"Search","locator":{"path":"button","tag":"button"},"allowed_actions":["click:submit"]}],
            "results":[{"ref":format!("{doc}:row"),"text":"New report","locator":{"path":"main","tag":"main"}}]})
    }
}
struct Source {
    reject: &'static str,
    state: Mutex<State>,
}
#[async_trait]
impl Transport for Source {
    async fn site(&self, call: SiteInvocation<'_>) -> Result<Value> {
        let mut state = self.state.lock().unwrap();
        match call.action {
            "open" => {
                state.opens += 1;
                Ok(
                    json!({"handle":{"page_id":"page","page_version":1,"url":"https://fixture.example/search"},"observation":state.view()}),
                )
            }
            "observe" => Ok(state.view()),
            "mark" => {
                state.marks += 1;
                if self.reject == "mark" && state.rejections == 0 {
                    state.rejections += 1;
                    return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
                }
                Ok(json!({}))
            }
            "act" => {
                state.acts += 1;
                if matches!(
                    call.input["input"]["action"]["action"].as_str(),
                    Some("read" | "scroll")
                ) {
                    return Ok(state.view());
                }
                if self.reject == "document" && state.rejections == 0 {
                    state.rejections += 1;
                    state.changed = true;
                    return Err(sites::failed("SITE_DOCUMENT_CHANGED"));
                }
                if call.input["input"]["action"]["action"] == "fill" {
                    state.value = "New".into();
                    state.fills += 1;
                } else if self.reject == "always" || self.reject == "act" && state.rejections == 0 {
                    state.rejections += 1;
                    return Err(sites::failed("SITE_ACTION_FORBIDDEN"));
                } else {
                    state.submitted = true;
                }
                Ok(json!({"accepted":true}))
            }
            "verify" => {
                state.verifications += 1;
                assert_eq!(state.value, "New");
                assert!(state.submitted);
                Ok(
                    json!({"verified":true,"body":"New report","url":"https://fixture.example/search","media_type":"text/plain"}),
                )
            }
            "geo_aliases" | "close" | "authorize" => Ok(json!({})),
            operation => panic!("Unexpected operation {operation}"),
        }
    }
    async fn invoke(&self, call: Invocation<'_>) -> Result<Value> {
        assert_eq!(call.task, "site_step");
        call.dispatch.sent()?;
        let mut state = self.state.lock().unwrap();
        state.models.push(call.prepared.input.clone());
        if matches!(self.reject, "expand" | "scroll") && state.models.len() == 1 {
            return Ok(if self.reject == "scroll" {
                json!({"action":{"action":"scroll","value":1}})
            } else {
                json!({"action":{"action":"read"}})
            });
        }
        let doc = if state.changed { "changed" } else { "doc" };
        if state.value != "New" {
            Ok(json!({"action":{"action":"fill","ref":format!("{doc}:input"),"value":"New"}}))
        } else if !state.submitted {
            Ok(
                json!({"action":{"action":"click","ref":format!("{doc}:submit"),"purpose":"submit"},"parameter_refs":{"term":format!("{doc}:input")}}),
            )
        } else {
            Ok(
                json!({"action":{"action":"finish"},"facts":[{"field":"term","value":"New","ref":format!("{doc}:row")}],"content_refs":[format!("{doc}:row")],"empty":false,"empty_ref":null}),
            )
        }
    }
    async fn validate(&self, _: &Endpoint) -> Result<()> {
        Ok(())
    }
    async fn risk(&self, _: &str, _: i64) -> Result<()> {
        Ok(())
    }
    async fn open_browser(&self, _: BrowserOpen<'_>) -> Result<Value> {
        unreachable!()
    }
    async fn close_browser(&self, _: &Value) -> Result<()> {
        unreachable!()
    }
}

async fn execute(reject: &'static str, cached: bool) -> (Result<Value>, Arc<Source>) {
    let source = Arc::new(Source {
        reject,
        state: Mutex::new(State {
            value: "Old".into(),
            ..Default::default()
        }),
    });
    let engine = Engine {
        transport: source.clone(),
        scheduler: Scheduler::default(),
        cache: None,
        background: false,
    };
    let mut snapshot = crate::tests::snapshot();
    snapshot.site_execution = oas_domain::SiteExecution::Administration { project_id: None };
    let context = ExecutionContext {
        request_id: id(),
        ui_language: "en".into(),
        cancel: CancellationToken::new(),
        deadline: tokio::time::Instant::now() + Duration::from_secs(5),
    };
    let run = Run::new(&engine, &snapshot, &context);
    let page = json!({"id":"page","version":1,"name":"Search","url":"https://fixture.example/search","query_mode":"query","fields":[{"key":"term","type":"text","label":"Search term","required":true}],"requested_outputs":[]});
    let parameters = json!({"term":"New"});
    let constraints = parameters.clone();
    let recipe = if cached {
        let view = source.state.lock().unwrap().view();
        let mut learner = oas_domain::site_flow::Learner::default();
        let refs = json!({"parameter_refs":{"term":"doc:input"}});
        learner
            .record(
                &json!({"action":"fill","ref":"doc:input","value":"New"}),
                &refs,
                &view,
                &parameters,
            )
            .unwrap();
        learner
            .record(
                &json!({"action":"click","ref":"doc:submit","purpose":"submit"}),
                &refs,
                &view,
                &parameters,
            )
            .unwrap();
        Some(learner.finish(&json!({"facts":[{"field":"term","value":"New","ref":"doc:row"}],"content_refs":["doc:row"],"empty":false,"empty_ref":null}),&view,&page,&parameters,&constraints,"Find New").unwrap())
    } else {
        None
    };
    let result = run
        .site_page_attempt(
            &page,
            &parameters,
            &constraints,
            "Find New",
            PageExecution {
                wait_close: true,
                recipe: recipe.as_ref(),
                learning_feedback: &Value::Null,
                dispatched: None,
            },
        )
        .await;
    (result, source)
}

#[tokio::test]
async fn preflight_and_act_rejections_preserve_values_in_one_learning_job() {
    for reject in ["mark", "act"] {
        let (result, source) = execute(reject, false).await;
        assert!(result.is_ok(), "{reject}: {result:?}");
        let state = source.state.lock().unwrap();
        assert_eq!(state.opens, 1);
        assert_eq!(state.fills, 1);
        assert_eq!(state.marks, 2);
        assert_eq!(state.verifications, 1);
        let corrected = state
            .models
            .iter()
            .find(|m| m["verification_feedback"]["retry_same_document"] == true)
            .unwrap();
        assert_eq!(corrected["observation"]["document_id"], "doc");
        assert_eq!(corrected["observation"]["controls"][0]["value"], "New");
        let recipe = &result.unwrap()["_flow_recipe"];
        assert_eq!(
            recipe["steps"].as_array().unwrap().len(),
            2,
            "the failed action is never compiled"
        );
    }
}
#[tokio::test]
async fn native_recovery_is_bounded_and_cached_document_changes_never_skip_an_action() {
    let (result, source) = execute("always", false).await;
    assert_eq!(result.unwrap_err().code, "SITE_ACTION_FORBIDDEN");
    {
        let state = source.state.lock().unwrap();
        assert_eq!(state.opens, 1);
        assert_eq!(state.rejections, 3);
        assert_eq!(state.fills, 1);
        assert_eq!(state.verifications, 0);
    }
    let (result, source) = execute("document", true).await;
    assert_eq!(result.unwrap_err().code, "SITE_DOCUMENT_CHANGED");
    let state = source.state.lock().unwrap();
    assert_eq!(state.acts, 1);
    assert_eq!(state.marks, 0);
    assert_eq!(state.verifications, 0);
    assert!(state.models.is_empty());
}

#[tokio::test]
async fn reading_or_scrolling_restores_the_full_next_model_observation() {
    for operation in ["expand", "scroll"] {
        let (result, source) = execute(operation, false).await;
        assert!(result.is_ok(), "{result:?}");
        let state = source.state.lock().unwrap();
        assert_eq!(state.models[0]["observation_window"], "focused");
        assert_eq!(state.models[1]["observation_window"], "full");
        assert_eq!(state.opens, 1);
    }
}
