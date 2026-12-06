use super::*;
use rquickjs::{CatchResultExt, Context, Function, Promise, Runtime};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

fn js_error(code: &str, error: impl std::fmt::Display) -> Error {
    let mut result = failure(code);
    result.details = Box::new(json!({"exception":crate::truncate(&error.to_string(),1500)}));
    result
}

fn runtime(deadline: Instant, cancelled: Arc<AtomicBool>, memory: usize) -> Result<Runtime> {
    let runtime = Runtime::new().map_err(|_| failure("SITE_NODE_LIMIT"))?;
    runtime.set_memory_limit(memory);
    runtime.set_max_stack_size(512 * 1024);
    runtime.set_interrupt_handler(Some(Box::new(move || {
        cancelled.load(Ordering::Relaxed) || Instant::now() >= deadline
    })));
    Ok(runtime)
}

pub fn validate_source(source: &str) -> Result<()> {
    if source.is_empty() || source.len() > SOURCE_LIMIT || source.contains('\0') {
        return Err(failure("SITE_NODE_SOURCE_INVALID"));
    }
    let runtime = runtime(
        Instant::now() + Duration::from_millis(100),
        Arc::new(AtomicBool::new(false)),
        8 * 1024 * 1024,
    )?;
    let context = Context::full(&runtime).map_err(|_| failure("SITE_NODE_LIMIT"))?;
    context.with(|ctx| {
        let exported = regex::Regex::new(r"\bmodule\s*\.\s*exports\s*=")
            .unwrap()
            .is_match(source);
        if !exported {
            return Err(failure("SITE_NODE_SOURCE_INVALID"));
        }
        let literal = serde_json::to_string(source).map_err(|_| Error::internal())?;
        ctx.eval::<Function, _>(format!("new Function({literal})"))
            .catch(&ctx)
            .map(|_| ())
            .map_err(|error| js_error("SITE_NODE_SOURCE_INVALID", error))
    })
}

/// Run inside a fresh interpreter. Its only native callable is the bounded host
/// bridge. No module loader, process, filesystem, sockets or browser globals are installed.
pub fn execute(
    source: &str,
    input: Value,
    deadline: Instant,
    cancelled: Arc<AtomicBool>,
    mut host: impl FnMut(&str, Value) -> Result<Value> + 'static,
) -> Result<Value> {
    let runtime = runtime(deadline, cancelled, 64 * 1024 * 1024)?;
    let context = Context::full(&runtime).map_err(|_| failure("SITE_NODE_LIMIT"))?;
    context.with(|ctx| {
        let bridge = Function::new(ctx.clone(), rquickjs::function::MutFn::new(move |method: String, args: String| -> String {
            let result = serde_json::from_str(&args).map_err(|_| failure("SITE_NODE_OUTPUT_INVALID"))
                .and_then(|args| host(&method, args));
            match result {
                Ok(value) => json!({"value":value}).to_string(),
                Err(error) => json!({"error":error.code}).to_string(),
            }
        })).map_err(|_| failure("SITE_NODE_EXECUTION_FAILED"))?;
        ctx.globals().set("__oas_bridge", bridge).map_err(|_| failure("SITE_NODE_EXECUTION_FAILED"))?;
        ctx.eval::<(), _>(include_str!("runtime.js")).map_err(|_| failure("SITE_NODE_EXECUTION_FAILED"))?;
        let script = format!("(async function(){{'use strict';const module={{exports:null}};const exports={{}};\n{source}\n;if(typeof module.exports!=='function')throw Error('INVALID_ENTRYPOINT');return JSON.stringify(await module.exports(Object.freeze({{page:__oas_page}}),{}));}})()", input);
        let result: String = ctx.eval::<Promise, _>(script).and_then(|promise| promise.finish()).catch(&ctx)
            .map_err(|error|js_error(if Instant::now() >= deadline {"SITE_NODE_LIMIT"} else {"SITE_NODE_EXECUTION_FAILED"},error))?;
        if result.len() > 512 * 1024 { return Err(failure("SITE_NODE_LIMIT")); }
        let value: Value = serde_json::from_str(&result).map_err(|_| failure("SITE_NODE_OUTPUT_INVALID"))?;
        validate_output(&value)?;
        Ok(value)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modules_are_bounded_and_only_receive_the_host_sdk() {
        let code = "module.exports=async (ctx,input)=>({status:'ready',diagnostics:{url:await ctx.page.url(),input,globals:[typeof process,typeof require,typeof fetch]}});";
        validate_source(code).unwrap();
        let result = execute(
            code,
            json!({"city":"York"}),
            Instant::now() + Duration::from_secs(1),
            Arc::new(AtomicBool::new(false)),
            |op, _| {
                assert_eq!(op, "url");
                Ok(json!("#result"))
            },
        )
        .unwrap();
        assert_eq!(result["diagnostics"]["input"]["city"], "York");
        assert_eq!(
            result["diagnostics"]["globals"],
            json!(["undefined", "undefined", "undefined"])
        );
        let looped = "module.exports=async()=>{while(true){}};";
        assert!(
            execute(
                looped,
                json!({}),
                Instant::now() + Duration::from_millis(20),
                Arc::new(AtomicBool::new(false)),
                |_, _| Ok(Value::Null)
            )
            .is_err()
        );
        let module = "module.exports=async()=>{await import('std');return {status:'ready'};};";
        assert!(
            execute(
                module,
                json!({}),
                Instant::now() + Duration::from_secs(1),
                Arc::new(AtomicBool::new(false)),
                |_, _| Ok(Value::Null)
            )
            .is_err()
        );
        let allocation = "module.exports=async()=>{const chunks=[];for(;;)chunks.push(new Uint8Array(1024*1024));};";
        assert!(
            execute(
                allocation,
                json!({}),
                Instant::now() + Duration::from_secs(1),
                Arc::new(AtomicBool::new(false)),
                |_, _| Ok(Value::Null)
            )
            .is_err()
        );
        assert!(
            execute(
                "module.exports=async(ctx)=>{await ctx.page._capture();return {status:'ready'}}",
                json!({}),
                Instant::now() + Duration::from_secs(1),
                Arc::new(AtomicBool::new(false)),
                |_, _| panic!("Internal collection must not be callable by uploaded code")
            )
            .is_err()
        );
        assert!(validate_output(&json!({"status":"ready"})).is_ok());
        assert!(validate_output(&json!({"status":"ready","source_selectors":["body"]})).is_err());
    }
}
