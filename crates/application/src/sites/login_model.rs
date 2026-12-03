use super::*;
use crate::{Dispatch, Invocation, journal::Journal};

impl Engine {
    /// Uses a private dispatch with a metadata-only record and no replay sink.
    pub async fn login_decision(
        &self,
        snapshot: &Snapshot,
        handle: &Value,
        view: &Value,
        context: &ExecutionContext,
    ) -> Result<Value> {
        let view = oas_domain::site_prompt::login_projection(view)?;
        let endpoint = snapshot
            .endpoints
            .iter()
            .find(|e| Some(&e.id) == snapshot.project.model_endpoint_id.as_ref())
            .ok_or_else(|| {
                Error::new(
                    "MODEL_NOT_CONFIGURED",
                    409,
                    "请配置项目生成模型。",
                    "Configure the project generation model.",
                )
            })?;
        tokio::select! {
            _=context.cancel.cancelled()=>Err(Error::cancelled()),
            result=tokio::time::timeout_at(context.deadline,async{
                self.transport.validate(endpoint).await?;
                let lease=self.scheduler.model_permit_class(endpoint,&context.request_id,&context.cancel,false).await?;
                let prepared=self.transport.preflight(endpoint,"site_login_step",&view).await?;
                self.transport.site(SiteInvocation{background:self.background,dispatched:None,action:"auth_check",input:&json!({"handle":handle}),snapshot,scheduler:&self.scheduler,request:&context.request_id,deadline:context.deadline,cancel:&context.cancel}).await?;
                let dispatch=Dispatch::new(Arc::new(std::sync::Mutex::new(Journal::new())),lease,json!({"kind":"model","task":"site_login_step"}),id(),context.cancel.clone());
                let remaining=context.deadline.saturating_duration_since(tokio::time::Instant::now());
                self.transport.invoke(Invocation{endpoint,task:"site_login_step",prepared:&prepared,snapshot,session:None,cancel:&context.cancel,dispatch:&dispatch,timeout:remaining}).await
                    .map_err(|e|Error::new(&e.code,e.status,"登录辅助模型暂时不可用。","The sign-in assistant is unavailable."))
            })=>result.unwrap_or_else(|_|Err(Error::timeout()))
        }
    }
}
