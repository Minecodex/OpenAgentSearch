use crate::repository::{Repository, db, missing};
use chrono::{Duration, Utc};
use oas_domain::{Error, Result, site_flow};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use uuid::Uuid;

pub struct FlowPublication<'a> {
    pub recipes: &'a Value,
    pub superseded: &'a Value,
    pub sample: &'a Value,
    pub access: &'a Value,
    pub result: &'a Value,
    pub attempts: u64,
}

pub(crate) fn view(page: &mut Value) {
    crate::site_nodes::view(page);
    let flow = page
        .as_object_mut()
        .and_then(|p| p.remove("_flow"))
        .unwrap_or(json!({}));
    page["flow"] = json!({"state":flow["state"].as_str().unwrap_or("unverified"),"version":flow["generation"].as_u64().unwrap_or(0),
        "task_id":flow["task"],"error":flow["error"],"verified_at":flow["verified_at"],"attempts":flow["attempts"].as_u64().unwrap_or(0)});
    page["enabled"] = json!(page["enabled"] == true && page["node"]["can_enable"] == true);
}
async fn page(tx: &mut PgConnection, owner: Option<Uuid>, key: &str) -> Result<Value> {
    sqlx::query_scalar("SELECT body FROM site_resources WHERE id=$1 AND kind='pages' AND NOT archived AND (project_id IS NULL OR project_id=$2) FOR UPDATE")
        .bind(Uuid::parse_str(key).map_err(|_|missing())?).bind(owner).fetch_optional(tx).await.map_err(db)?.ok_or_else(missing)
}
async fn save(tx: &mut PgConnection, body: &Value) -> Result<()> {
    sqlx::query("UPDATE site_resources SET body=$2,updated_at=now() WHERE id=$1 AND NOT archived")
        .bind(Uuid::parse_str(body["id"].as_str().ok_or_else(missing)?).map_err(|_| missing())?)
        .bind(body)
        .execute(tx)
        .await
        .map_err(db)?;
    Ok(())
}
impl Repository {
    pub async fn site_flow_load(
        &self,
        caller: Option<Uuid>,
        key: &str,
        administration: bool,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        let body = page(&mut tx, caller, key).await?;
        if !administration && (body["enabled"] != true || body["_flow"]["state"] != "ready") {
            return Err(site_flow::needs_trial());
        }
        let result = json!({"recipes":body["_flow"]["recipes"].as_array().cloned().unwrap_or_default(),"version":body["_flow"]["generation"],"state":body["_flow"]["state"]});
        tx.commit().await.map_err(db)?;
        Ok(result)
    }
    pub async fn site_flow_begin(&self, owner: Option<Uuid>, task: &str) -> Result<()> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        crate::sites::project(&mut tx, owner).await?;
        let id = Uuid::parse_str(task).map_err(|_| missing())?;
        let row=sqlx::query("SELECT body FROM site_tasks WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind IN ('trial','repair') AND state IN ('pending','running') AND expires_at>now() FOR UPDATE")
            .bind(id).bind(owner).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        let mut input: Value = row.get("body");
        let mut body = page(
            &mut tx,
            owner,
            input["page_id"].as_str().ok_or_else(missing)?,
        )
        .await?;
        if input
            .get("_page_version")
            .is_some_and(|v| v != &body["version"])
        {
            return Err(oas_domain::sites::conflict());
        }
        if body["project_id"] != json!(owner) {
            return Err(missing());
        }
        if let Some(other) = body["_flow"]["task"].as_str().filter(|s| *s != task) {
            let busy:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM site_tasks WHERE id=$1 AND state IN ('pending','running') AND expires_at>now())")
                .bind(Uuid::parse_str(other).ok()).fetch_one(&mut *tx).await.map_err(db)?;
            if busy {
                return Err(Error::new(
                    "SITE_FLOW_BUSY",
                    409,
                    "此网页已有学习或修复任务。",
                    "This webpage already has a learning or repair task.",
                ));
            }
        }
        let generation = body["_flow"]["generation"].as_u64().unwrap_or(0) + 1;
        if body["enabled"] == true && body["_flow"]["state"] == "ready" {
            input["_prior_ready_task"] = body["_flow"]["task"].clone();
        }
        if !body["_flow"].is_object() {
            body["_flow"] = json!({"recipes":[]});
        }
        body["_flow"]["generation"] = json!(generation);
        body["_flow"]["task"] = json!(task);
        body["_flow"]["state"] = json!("learning");
        body["_flow"]["error"] = Value::Null;
        input["_page_version"] = body["version"].clone();
        input["_flow_generation"] = json!(generation);
        sqlx::query("UPDATE site_tasks SET body=$2 WHERE id=$1")
            .bind(id)
            .bind(&input)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        save(&mut tx, &body).await?;
        tx.commit().await.map_err(db)
    }
    pub async fn site_flow_publish(
        &self,
        owner: Option<Uuid>,
        task: &str,
        publication: FlowPublication<'_>,
    ) -> Result<Value> {
        let FlowPublication {
            recipes,
            superseded,
            sample,
            access,
            result,
            attempts,
        } = publication;
        if recipes
            .as_array()
            .is_none_or(|r| r.is_empty() || r.len() > 16)
            || recipes.to_string().len() > 256 * 1024
        {
            return Err(site_flow::failed());
        }
        let mut tx = self.pool.begin().await.map_err(db)?;
        crate::sites::project(&mut tx, owner).await?;
        let row=sqlx::query("SELECT body FROM site_tasks WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind IN ('trial','repair') AND state='running' AND expires_at>now() FOR UPDATE")
            .bind(Uuid::parse_str(task).map_err(|_|missing())?).bind(owner).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        let input: Value = row.get("body");
        let mut body = page(
            &mut tx,
            owner,
            input["page_id"].as_str().ok_or_else(missing)?,
        )
        .await?;
        if body["version"] != input["_page_version"]
            || body["_flow"]["generation"] != input["_flow_generation"]
            || body["_flow"]["task"] != task
        {
            return Err(oas_domain::sites::conflict());
        }
        if recipes
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["definition"] != site_flow::definition(&body) || r["version"] != 1)
        {
            return Err(site_flow::failed());
        }
        crate::sites::check_grants(&mut tx, owner, access, true).await?;
        let definition = site_flow::definition(&body);
        let replaced = input["_repair_reason"]
            .is_string()
            .then(|| input["capability_id"].as_str())
            .flatten();
        let obsolete: std::collections::HashSet<_> = superseded
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let mut seen = std::collections::HashSet::new();
        let retained: Vec<_> = recipes
            .as_array()
            .unwrap()
            .iter()
            .chain(
                body["_flow"]["recipes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|r| {
                        replaced.is_none_or(|old| site_flow::capability_id(r) != old)
                            && !obsolete.contains(site_flow::program_id(r).as_str())
                    }),
            )
            .filter(|r| r["definition"] == definition && seen.insert(site_flow::program_id(r)))
            .take(16)
            .cloned()
            .collect();
        body["_flow"]["state"] = json!("ready");
        body["_flow"]["recipes"] = json!(retained);
        body["_flow"]["sample"] = sample.clone();
        body["_flow"]["verified_at"] = json!(Utc::now());
        body["_flow"]["attempts"] = json!(attempts);
        body["_flow"]["error"] = Value::Null;
        body["enabled"] = json!(true);
        save(&mut tx, &body).await?;
        sqlx::query("UPDATE site_tasks SET state='complete',result=$2,error=NULL,updated_at=now() WHERE id=$1")
            .bind(Uuid::parse_str(task).map_err(|_|missing())?).bind(result).execute(&mut *tx).await.map_err(db)?;
        tx.commit().await.map_err(db)?;
        Ok(json!({"state":"ready","version":input["_flow_generation"]}))
    }
    pub async fn site_flow_fail(
        &self,
        owner: Option<Uuid>,
        task: &str,
        error: &Value,
    ) -> Result<()> {
        self.site_flow_failure(owner, task, error, false).await
    }
    pub async fn site_flow_failure(
        &self,
        owner: Option<Uuid>,
        task: &str,
        error: &Value,
        planning_only: bool,
    ) -> Result<()> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        let row=sqlx::query_scalar::<_,Value>("SELECT body FROM site_tasks WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind IN ('trial','repair') AND state<>'complete' AND (state<>'cancelled' OR $3='CANCELLED') FOR UPDATE")
            .bind(Uuid::parse_str(task).map_err(|_|missing())?).bind(owner).bind(error["code"].as_str().unwrap_or("")).fetch_optional(&mut *tx).await.map_err(db)?;
        if let Some(input) = row
            && let Ok(mut body) =
                page(&mut tx, owner, input["page_id"].as_str().unwrap_or("")).await
            && body["version"] == input["_page_version"]
            && body["_flow"]["task"] == task
            && (input["_flow_generation"].is_null()
                || body["_flow"]["generation"] == input["_flow_generation"])
        {
            if planning_only
                && body["enabled"] == true
                && body["_flow"]["state"] == "learning"
                && input["_prior_ready_task"].is_string()
            {
                body["_flow"]["state"] = json!("ready");
                body["_flow"]["task"] = input["_prior_ready_task"].clone();
                body["_flow"]["error"] = Value::Null;
            } else {
                body["_flow"]["state"] = json!(if error["code"] == "SITE_LOGIN_REQUIRES_USER" {
                    "needs_login"
                } else {
                    "blocked"
                });
                body["_flow"]["error"] = json!({"code":error["code"],"message":error["message"]});
            }
            save(&mut tx, &body).await?;
        }
        tx.commit().await.map_err(db)
    }
    pub async fn site_flow_queue(
        &self,
        caller: Option<Uuid>,
        key: &str,
        version: &Value,
        generation: &Value,
        sample: &Value,
        error: &str,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        // Match authorization's project -> page order before the repair INSERT
        // takes a project FK lock. A page-first lock can deadlock delivery.
        crate::sites::project(&mut tx, caller).await?;
        let mut body = page(&mut tx, caller, key).await?;
        if body["version"] != *version
            || body["_flow"]["generation"] != *generation
            || body["enabled"] != true
            || body["_flow"]["state"] != "ready"
        {
            return Ok(json!({"queued":false}));
        }
        let owner = body["project_id"]
            .as_str()
            .and_then(|s| Uuid::parse_str(s).ok());
        let task = Uuid::new_v4();
        let expires = Utc::now() + Duration::minutes(10);
        let mut input = sample.clone();
        input["page_id"] = json!(key);
        input["_repair_reason"] = json!(error);
        input["_page_version"] = body["version"].clone();
        sqlx::query("INSERT INTO site_tasks(id,project_id,kind,administrator,body,expires_at) VALUES($1,$2,'repair','system:site-repair',$3,$4)")
            .bind(task).bind(owner).bind(&input).bind(expires).execute(&mut *tx).await.map_err(db)?;
        body["_flow"]["state"] = json!("repairing");
        body["_flow"]["task"] = json!(task);
        body["_flow"]["error"] = json!({"code":error});
        save(&mut tx, &body).await?;
        tx.commit().await.map_err(db)?;
        Ok(json!({"queued":true,"task_id":task}))
    }
    pub async fn site_flow_claim(&self) -> Result<Option<Value>> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        let row=sqlx::query("SELECT id,project_id,body FROM site_tasks WHERE kind='repair' AND state='pending' AND expires_at>now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1")
            .fetch_optional(&mut *tx).await.map_err(db)?;
        let Some(row) = row else { return Ok(None) };
        let task: Uuid = row.get("id");
        let owner: Option<Uuid> = row.get("project_id");
        let value = json!({"id":task,"project_id":owner,"input":row.get::<Value,_>("body")});
        sqlx::query("UPDATE site_tasks SET state='running',expires_at=now()+($2::bigint * interval '1 second'),updated_at=now() WHERE id=$1")
            .bind(task).bind(oas_domain::sites::TASK_TTL_SECONDS).execute(&mut *tx).await.map_err(db)?;
        tx.commit().await.map_err(db)?;
        Ok(Some(value))
    }
    pub async fn site_flow_expire(&self, task: &str) -> Result<()> {
        let owner = sqlx::query_scalar::<_, Option<Uuid>>(
            "SELECT project_id FROM site_tasks WHERE id=$1 AND kind IN ('trial','repair')",
        )
        .bind(Uuid::parse_str(task).map_err(|_| missing())?)
        .fetch_optional(&self.pool)
        .await
        .map_err(db)?;
        if let Some(owner) = owner {
            self.site_flow_fail(owner,task,&json!({"code":"REQUEST_TIMEOUT","message":"查询流程任务超时 / Workflow task timed out."})).await?;
        }
        Ok(())
    }
}
