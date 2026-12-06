use crate::repository::{Repository, db, missing};
use oas_domain::{Result, site_node, sites};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

impl Repository {
    pub async fn site_task_progress(
        &self,
        owner: Option<Uuid>,
        task_id: &str,
        progress: &Value,
    ) -> Result<Value> {
        oas_domain::validation::allowed_fields(progress, &["phase", "planned_queries", "query"])?;
        if !matches!(
            progress["phase"].as_str(),
            Some("executing" | "collecting" | "selecting" | "answering")
        ) {
            return Err(oas_domain::Error::invalid("phase"));
        }
        let mut tx = self.pool.begin().await.map_err(db)?;
        crate::sites::project(&mut tx, owner).await?;
        let updated=sqlx::query("UPDATE site_tasks SET result=COALESCE(result,'{}'::jsonb)||$3 WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind='trial' AND state IN ('pending','running') AND expires_at>now()")
            .bind(Uuid::parse_str(task_id).map_err(|_|missing())?).bind(owner).bind(progress).execute(&mut *tx).await.map_err(db)?.rows_affected();
        if updated != 1 {
            return Err(sites::conflict());
        }
        tx.commit().await.map_err(db)?;
        Ok(json!({"updated":true}))
    }
    pub async fn site_node_begin_trial(
        &self,
        owner: Option<Uuid>,
        page_id: &str,
        task_id: &str,
        expected: &Value,
    ) -> Result<u64> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        crate::sites::project(&mut tx, owner).await?;
        let task = Uuid::parse_str(task_id).map_err(|_| missing())?;
        let mut input:Value=sqlx::query_scalar("SELECT body FROM site_tasks WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind='trial' AND state='pending' FOR UPDATE")
            .bind(task).bind(owner).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        let id = Uuid::parse_str(page_id).map_err(|_| missing())?;
        let mut page:Value=sqlx::query_scalar("SELECT body FROM site_resources WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND NOT archived AND kind='pages' FOR UPDATE")
            .bind(id).bind(owner).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        if page["version"] != *expected {
            return Err(sites::conflict());
        }
        if !page["_node"].is_object() {
            return Err(site_node::failure("SITE_NODE_REQUIRED"));
        }
        if !site_node::contract_matches(&page, &page["_node"]) {
            return Err(site_node::failure("SITE_NODE_STALE"));
        }
        if page["_node"]["state"] == "testing" {
            return Err(site_node::failure("SITE_NODE_TEST_RUNNING"));
        }
        let epoch = page["_node"]["epoch"].as_u64().unwrap_or(0) + 1;
        page["_node"]["epoch"] = json!(epoch);
        page["_node"]["state"] = json!("testing");
        page["_node"]["trial_task"] = json!(task_id);
        page["_node"]["trial"] = Value::Null;
        page["enabled"] = json!(false);
        input["_node_epoch"] = json!(epoch);
        sqlx::query("UPDATE site_tasks SET body=$2 WHERE id=$1")
            .bind(task)
            .bind(input)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        sqlx::query("UPDATE site_resources SET body=$2,updated_at=now() WHERE id=$1")
            .bind(id)
            .bind(page)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        tx.commit().await.map_err(db)?;
        Ok(epoch)
    }

    pub async fn site_node_finish_trial(&self, owner: Option<Uuid>, task_id: &str) -> Result<()> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        // All publication paths lock project, task, then webpage.
        if crate::sites::project(&mut tx, owner).await.is_err() {
            return Ok(());
        }
        let Some(task)=sqlx::query("SELECT state,body AS input,COALESCE(result,'null'::jsonb) AS result,COALESCE(error,'null'::jsonb) AS error,expires_at>now() AS alive FROM site_tasks WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind='trial' FOR SHARE")
            .bind(Uuid::parse_str(task_id).map_err(|_|missing())?).bind(owner).fetch_optional(&mut *tx).await.map_err(db)? else{return Ok(());};
        let input: Value = task.get("input");
        if input["_node_execution"] != true || input["node_source"].is_string() {
            return Ok(());
        }
        let state: String = task.get("state");
        if task.get::<bool, _>("alive") && ["pending", "running"].contains(&state.as_str()) {
            return Ok(());
        }
        let Some(key) = input["page_id"]
            .as_str()
            .and_then(|s| Uuid::parse_str(s).ok())
        else {
            return Ok(());
        };
        let Some(mut page)=sqlx::query_scalar::<_,Value>("SELECT body FROM site_resources WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind='pages' AND NOT archived FOR UPDATE")
            .bind(key).bind(owner).fetch_optional(&mut *tx).await.map_err(db)? else{return Ok(());};
        if page["_node"]["trial_task"] != task_id || page["_node"]["epoch"] != input["_node_epoch"]
        {
            return Ok(());
        }
        let result: Value = task.get("result");
        let error: Value = task.get("error");
        let passed = state == "complete"
            && task.get::<bool, _>("alive")
            && page["version"] == input["_node_page_version"]
            && site_node::contract_matches(&page, &page["_node"])
            && !input["parameters"].is_object()
            && result["planning_mode"] == "natural_language"
            && result["queries"].as_array().is_some_and(|queries| {
                !queries.is_empty()
                    && queries.iter().all(|q| {
                        q["node"]["contract_valid"] == true
                            && q["node"]["sha256"] == page["_node"]["sha256"]
                            && matches!(q["node"]["status"].as_str(), Some("ready" | "empty"))
                            && q["result"]["collection"]["owner"] == "platform"
                            && q["result"]["answer"]["supported"] == true
                            && q["verified"] == true
                            && q["result"]["documents"]
                                .as_array()
                                .is_some_and(|d| !d.is_empty())
                    })
            });
        page["_node"]["state"] = json!(if passed {
            "trial_passed"
        } else if state == "cancelled" {
            "pending_trial"
        } else if error["code"] == "SITE_LOGIN_REQUIRES_USER" {
            "needs_login"
        } else {
            "failed"
        });
        page["_node"]["trial"] = if passed {
            json!({"fingerprint":site_node::validation_key(&page,&page["_node"]),"request_id":task_id,"tested_at":chrono::Utc::now()})
        } else {
            Value::Null
        };
        page["_node"]["trial_task"] = Value::Null;
        page["_node"]["last_trial"] = json!({"state":state,"request_id":task_id,"error_code":error["code"],"finished_at":chrono::Utc::now()});
        page["enabled"] = json!(false);
        sqlx::query("UPDATE site_resources SET body=$2,updated_at=now() WHERE id=$1")
            .bind(key)
            .bind(page)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        tx.commit().await.map_err(db)?;
        Ok(())
    }

    pub async fn recover_site_node_trials(&self) -> Result<()> {
        let rows=sqlx::query("SELECT p.project_id,p.body#>>'{_node,trial_task}' AS task FROM site_resources p JOIN site_tasks t ON t.id::text=p.body#>>'{_node,trial_task}' WHERE NOT p.archived AND (t.state NOT IN ('pending','running') OR t.expires_at<=now())").fetch_all(&self.pool).await.map_err(db)?;
        for row in rows {
            self.site_node_finish_trial(row.get("project_id"), &row.get::<String, _>("task"))
                .await?;
        }
        // Older contract-ready states never constitute a successful live trial.
        sqlx::query("UPDATE site_resources SET body=jsonb_set(body,'{enabled}','false') WHERE kind='pages' AND NOT archived AND body->>'enabled'='true' AND (body#>>'{_node,state}' IS DISTINCT FROM 'trial_passed' OR body#>'{_node,trial}' IS NULL)").execute(&self.pool).await.map_err(db)?;
        Ok(())
    }
}
