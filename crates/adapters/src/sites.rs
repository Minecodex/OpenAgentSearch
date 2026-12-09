use crate::repository::{Repository, db, missing};
use chrono::{DateTime, Duration, Utc};
use oas_domain::{
    Error, Result,
    sites::{self, conflict},
};
use serde_json::{Value, json};
use sqlx::{PgConnection, Row};
use uuid::Uuid;

fn uuid(value: &str) -> Result<Uuid> {
    Uuid::parse_str(value).map_err(|_| missing())
}
fn write_error(error: sqlx::Error) -> Error {
    if error
        .as_database_error()
        .is_some_and(|e| e.is_unique_violation())
    {
        Error::new(
            "SITE_ALREADY_EXISTS",
            409,
            "此分类名称或网页入口已存在。",
            "The category name or page URL already exists.",
        )
    } else {
        db(error)
    }
}
pub(crate) async fn project(connection: &mut PgConnection, owner: Option<Uuid>) -> Result<()> {
    let Some(key) = owner else {
        return Ok(());
    };
    sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM resources WHERE id=$1 AND kind='projects' AND NOT archived FOR UPDATE",
    )
    .bind(key)
    .fetch_optional(connection)
    .await
    .map_err(db)?
    .ok_or_else(missing)?;
    Ok(())
}
async fn current(
    connection: &mut PgConnection,
    project: Option<Uuid>,
    kind: &str,
    key: Uuid,
) -> Result<Value> {
    sqlx::query_scalar("SELECT body FROM site_resources WHERE project_id IS NOT DISTINCT FROM $1 AND id=$2 AND kind=$3 AND NOT archived FOR UPDATE")
        .bind(project).bind(key).bind(kind).fetch_optional(connection).await.map_err(db)?.ok_or_else(missing)
}
async fn visible(
    connection: &mut PgConnection,
    caller: Option<Uuid>,
    kind: &str,
    key: Uuid,
) -> Result<Value> {
    sqlx::query_scalar("SELECT body FROM site_resources WHERE (project_id IS NULL OR project_id=$1) AND id=$2 AND kind=$3 AND NOT archived FOR SHARE")
        .bind(caller).bind(key).bind(kind).fetch_optional(connection).await.map_err(db)?.ok_or_else(missing)
}
fn scope(owner: Option<Uuid>) -> &'static str {
    if owner.is_some() { "project" } else { "public" }
}
async fn page_view(
    connection: &mut PgConnection,
    pid: Option<Uuid>,
    mut page: Value,
) -> Result<Value> {
    let row = if let Some(account) = page["account_id"].as_str() {
        sqlx::query("SELECT s.state,s.verified_at,(a.body->>'enabled'='true' AND NOT a.archived AND s.account_version=(a.body->>'credential_version')::bigint) AS valid FROM site_sessions s JOIN site_resources a ON a.id=s.account_id WHERE (a.project_id IS NULL OR a.project_id=$1) AND s.project_id IS NOT DISTINCT FROM a.project_id AND s.origin=$2 AND s.account_id=$3")
            .bind(pid).bind(url::Url::parse(page["url"].as_str().unwrap_or("")).map_err(|_|Error::internal())?.origin().ascii_serialization())
            .bind(uuid(account)?).fetch_optional(&mut *connection).await.map_err(db)?
    } else {
        None
    };
    page["login_state"] = json!(if page["protected"] != true {
        "public".to_owned()
    } else if let Some(row) = &row {
        if row.get::<bool, _>("valid") {
            row.get::<String, _>("state")
        } else {
            "expired".into()
        }
    } else {
        "unauthenticated".into()
    });
    page["verified_at"] = row
        .map(|r| json!(r.get::<Option<DateTime<Utc>>, _>("verified_at")))
        .unwrap_or(Value::Null);
    crate::site_flows::view(&mut page);
    Ok(page)
}
fn revoked() -> Error {
    Error::new(
        "SITE_ACCESS_REVOKED",
        403,
        "站点访问资格已变化，材料不可继续使用。",
        "Site access changed. The material is no longer available.",
    )
}

pub(crate) async fn check_grants(
    tx: &mut PgConnection,
    caller: Option<Uuid>,
    access: &Value,
    exact: bool,
) -> Result<()> {
    for item in access.as_array().into_iter().flatten() {
        if item
            .get("caller_project_id")
            .is_some_and(|pid| pid != &json!(caller))
        {
            return Err(revoked());
        }
        for (kind, key, owner_field) in [
            ("pages", "page_id", "page_project_id"),
            ("accounts", "account_id", "account_project_id"),
        ] {
            let Some(key) = item[key].as_str() else {
                continue;
            };
            let current = visible(tx, caller, kind, uuid(key)?)
                .await
                .map_err(|e| if e.code == "NOT_FOUND" { revoked() } else { e })?;
            let stale = if kind == "pages" {
                current["account_id"] != item["account_id"]
                    || exact && current["version"] != item["page_version"]
            } else {
                current["credential_version"] != item["credential_version"]
            };
            if stale
                || current["enabled"] != true
                    && (exact || kind == "accounts")
                    && !(kind == "pages" && item["administration"] == true)
                || item
                    .get(owner_field)
                    .is_some_and(|owner| owner != &current["project_id"])
            {
                return Err(revoked());
            }
        }
    }
    Ok(())
}
impl Repository {
    pub async fn site_check_access(
        &self,
        project_id: Option<Uuid>,
        access: &Value,
        exact: bool,
    ) -> Result<()> {
        if access.as_array().is_none_or(Vec::is_empty) {
            return Ok(());
        }
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, project_id).await?;
        check_grants(&mut tx, project_id, access, exact).await?;
        tx.commit().await.map_err(db)
    }
    pub async fn site_history_check(&self, request: &str) -> Result<()> {
        let row = sqlx::query_as::<_, (Option<Uuid>, Value)>(
            "SELECT project_id,COALESCE(payload#>'{evidence,site_access}','[]'::jsonb) FROM requests WHERE id=$1 AND expires_at>now()",
        )
        .bind(uuid(request)?)
        .fetch_optional(&self.pool)
        .await
        .map_err(db)?
        .ok_or_else(missing)?;
        self.site_check_access(row.0, &row.1, false).await
    }
    pub async fn site_secret(&self, project_id: Option<Uuid>, key: &str) -> Result<(Value, Value)> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, project_id).await?;
        let account = visible(&mut tx, project_id, "accounts", uuid(key)?).await?;
        if account["enabled"] != true {
            return Err(sites::authentication());
        }
        let bytes = sqlx::query_scalar::<_, Option<Vec<u8>>>(
            "SELECT secret FROM site_resources WHERE id=$1",
        )
        .bind(uuid(key)?)
        .fetch_one(&mut *tx)
        .await
        .map_err(db)?;
        tx.commit().await.map_err(db)?;
        Ok((
            account,
            bytes
                .map(|v| self.secrets.decrypt(&v))
                .transpose()?
                .unwrap_or(json!({})),
        ))
    }
    pub async fn site_catalog(&self, project_id: Option<Uuid>) -> Result<Value> {
        self.read_site_catalog(project_id, false, false).await
    }
    pub async fn effective_site_catalog(&self, project_id: Option<Uuid>) -> Result<Value> {
        self.execution_site_catalog(project_id, true).await
    }
    pub async fn execution_site_catalog(
        &self,
        owner: Option<Uuid>,
        include_public: bool,
    ) -> Result<Value> {
        self.read_site_catalog(owner, include_public, true).await
    }
    async fn read_site_catalog(
        &self,
        pid: Option<Uuid>,
        effective: bool,
        execution: bool,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, pid).await?;
        let resources=sqlx::query("SELECT kind,body FROM site_resources WHERE (project_id IS NULL OR project_id=$1) AND NOT archived ORDER BY created_at,id")
            .bind(pid).fetch_all(&mut *tx).await.map_err(db)?;
        let mut catalog = json!({"categories":[],"pages":[],"accounts":[],"available_accounts":[]});
        for row in &resources {
            let kind: String = row.get("kind");
            let body: Value = row.get("body");
            if kind == "accounts" {
                catalog["available_accounts"]
                    .as_array_mut()
                    .unwrap()
                    .push(body.clone());
            }
            if effective || body["project_id"] == json!(pid) {
                catalog[&kind].as_array_mut().unwrap().push(body);
            }
        }
        let sessions=sqlx::query("SELECT origin,account_id,account_version,state,verified_at FROM site_sessions WHERE project_id IS NULL OR project_id=$1")
            .bind(pid).fetch_all(&mut *tx).await.map_err(db)?;
        for page in catalog["pages"].as_array_mut().unwrap() {
            let origin = url::Url::parse(page["url"].as_str().unwrap_or(""))
                .ok()
                .map(|u| u.origin().ascii_serialization());
            let account = resources_account(&resources, page["account_id"].as_str());
            let session = sessions.iter().find(|r| {
                Some(r.get::<String, _>("origin")) == origin
                    && Some(r.get::<Uuid, _>("account_id").to_string()).as_deref()
                        == page["account_id"].as_str()
            });
            let state = if page["protected"] != true {
                "public".to_owned()
            } else if let Some(s) = session {
                if account.as_ref().is_some_and(|a| {
                    a["enabled"] == true
                        && a["credential_version"].as_i64() == Some(s.get("account_version"))
                }) {
                    s.get::<String, _>("state")
                } else {
                    "expired".into()
                }
            } else {
                "unauthenticated".into()
            };
            page["login_state"] = json!(state);
            page["verified_at"] = session
                .map(|s| json!(s.get::<Option<DateTime<Utc>>, _>("verified_at")))
                .unwrap_or(Value::Null);
            if execution {
                page["capabilities"] = json!(oas_domain::site_flow::capabilities(page));
            }
            crate::site_flows::view(page);
            if execution && page["node"].is_object() {
                page["capabilities"] = json!(
                    oas_domain::site_node::capability(page)
                        .into_iter()
                        .collect::<Vec<_>>()
                );
            }
        }
        tx.commit().await.map_err(db)?;
        Ok(catalog)
    }
    pub async fn site_resource(&self, owner: Option<Uuid>, kind: &str, key: &str) -> Result<Value> {
        self.read_site_resource(owner, kind, key, false).await
    }
    pub async fn visible_site_resource(
        &self,
        caller: Option<Uuid>,
        kind: &str,
        key: &str,
    ) -> Result<Value> {
        self.read_site_resource(caller, kind, key, true).await
    }
    async fn read_site_resource(
        &self,
        caller: Option<Uuid>,
        kind: &str,
        key: &str,
        include_public: bool,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, caller).await?;
        let mut value = if include_public {
            visible(&mut tx, caller, kind, uuid(key)?).await?
        } else {
            current(&mut tx, caller, kind, uuid(key)?).await?
        };
        if kind == "pages" {
            value = page_view(&mut tx, caller, value).await?;
        }
        tx.commit().await.map_err(db)?;
        Ok(value)
    }
    pub async fn site_save(
        &self,
        project_id: Option<Uuid>,
        kind: &str,
        key: Option<&str>,
        body: Value,
    ) -> Result<Value> {
        sites::validate(kind, &body)?;
        let pid = project_id;
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, pid).await?;
        let result = self.site_save_in(&mut tx, pid, kind, key, body).await?;
        tx.commit().await.map_err(db)?;
        if kind == "pages" {
            self.site_resource(project_id, kind, result["id"].as_str().unwrap())
                .await
        } else {
            Ok(result)
        }
    }
    pub(crate) async fn site_save_in(
        &self,
        tx: &mut PgConnection,
        pid: Option<Uuid>,
        kind: &str,
        key: Option<&str>,
        mut body: Value,
    ) -> Result<Value> {
        sites::validate(kind, &body)?;
        if key.is_some() != body.get("expected_version").is_some() {
            return Err(Error::invalid("expected_version"));
        }
        let key = key.map(uuid).transpose()?.unwrap_or_else(Uuid::new_v4);
        let old = if body.get("expected_version").is_some() {
            Some(current(tx, pid, kind, key).await?)
        } else if key_is_present(tx, key).await? {
            return Err(conflict());
        } else {
            None
        };
        if old
            .as_ref()
            .is_some_and(|v| v["version"] != body["expected_version"])
        {
            return Err(conflict());
        }
        if old.is_none() && body.get("expected_version").is_some() {
            return Err(conflict());
        }
        let version = old
            .as_ref()
            .and_then(|v| v["version"].as_i64())
            .unwrap_or(0)
            + 1;
        let mut secret = None;
        if kind == "categories" {
            body["description"] = json!(body["description"].as_str().unwrap_or(""));
        }
        if kind == "accounts" {
            secret = sqlx::query_scalar::<_, Option<Vec<u8>>>(
                "SELECT secret FROM site_resources WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2",
            )
            .bind(key)
            .bind(pid)
            .fetch_optional(&mut *tx)
            .await
            .map_err(db)?
            .flatten();
            match body["secret_action"].as_str().unwrap_or("keep") {
                "replace" => secret = Some(self.secrets.encrypt(&body["secret"])?),
                "clear" => {}
                _ => {}
            }
            if body["secret_action"] == "clear" {
                secret = None;
            }
            body["has_secret"] = json!(secret.is_some());
            body["enabled"] = json!(body["enabled"].as_bool().unwrap_or(true));
            let revoked = old.as_ref().is_some_and(|v| {
                v["username"] != body["username"]
                    || v["expected_identity"].as_str().unwrap_or("")
                        != body["expected_identity"].as_str().unwrap_or("")
                    || body["enabled"] != v["enabled"]
                    || matches!(body["secret_action"].as_str(), Some("replace" | "clear"))
            });
            body["credential_version"] = json!(
                old.as_ref()
                    .and_then(|v| v["credential_version"].as_i64())
                    .unwrap_or(1)
                    + i64::from(revoked)
            );
            if revoked {
                sqlx::query("UPDATE site_sessions SET state='expired',generation=generation+1,profile=NULL,lease_id=NULL,lease_until=NULL,lease_project_id=NULL WHERE project_id IS NOT DISTINCT FROM $1 AND account_id=$2")
                    .bind(pid).bind(key).execute(&mut *tx).await.map_err(db)?;
                sqlx::query("UPDATE site_resources SET body=jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(body,'{enabled}','false'),'{_node,state}','\"pending_trial\"'),'{_node,trial}','null'),'{_node,trial_task}','null'),'{_node,epoch}',to_jsonb(COALESCE((body#>>'{_node,epoch}')::bigint,0)+1)),updated_at=now() WHERE kind='pages' AND NOT archived AND body->>'account_id'=$1 AND jsonb_typeof(body->'_node')='object'")
                    .bind(key.to_string()).execute(&mut *tx).await.map_err(db)?;
            }
        }
        if kind == "pages" {
            for field in ["allowed_origins", "login_origins"] {
                if body.get(field).is_none() {
                    body[field] = json!([]);
                }
            }
            let category = sites::text(&body, "category_id", 80)?;
            body["category_id"] =
                current(tx, pid, "categories", uuid(category)?).await?["id"].clone();
            if !body["account_id"].is_null() {
                let account = body["account_id"]
                    .as_str()
                    .ok_or_else(|| Error::invalid("account_id"))?;
                let account = Uuid::parse_str(account).map_err(|_| Error::invalid("account_id"))?;
                body["account_id"] = visible(tx, pid, "accounts", account).await?["id"].clone();
            }
            body["enabled"] = json!(old.is_some() && body["enabled"].as_bool().unwrap_or(false));
            let activating =
                body["enabled"] == true && old.as_ref().is_some_and(|p| p["enabled"] != true);
            body["protected"] = json!(body["protected"].as_bool().unwrap_or(false));
            body["country"] = json!(body["country"].as_str().unwrap_or(""));
            let fields: Vec<sites::Field> =
                serde_json::from_value(body.get("fields").cloned().unwrap_or(json!([])))
                    .map_err(|_| Error::invalid("fields"))?;
            body["fields"] = serde_json::to_value(fields).map_err(|_| Error::internal())?;
            body["url"] = json!(
                url::Url::parse(body["url"].as_str().unwrap())
                    .map_err(|_| Error::invalid("url"))?
                    .to_string()
            );
            if let Some(old) = &old {
                body["method"] = old["method"].clone();
                if ["fields", "url", "country", "account_id", "protected"]
                    .iter()
                    .any(|k| old[k] != body[k])
                {
                    body["method"] = Value::Null;
                }
            }
            body["_flow"] = old
                .as_ref()
                .map(|v| v["_flow"].clone())
                .filter(Value::is_object)
                .unwrap_or(json!({"state":"unverified","generation":0,"recipes":[]}));
            if let Some(node) = old.as_ref().and_then(|page| page.get("_node")) {
                body["_node"] = node.clone();
            }
            let changed = old.as_ref().is_some_and(|v| {
                oas_domain::site_node::definition(v) != oas_domain::site_node::definition(&body)
            });
            if changed {
                body["_flow"] = json!({"state":"unverified","generation":body["_flow"]["generation"].as_u64().unwrap_or(0)+1,"recipes":[]});
            }
            if changed {
                body["enabled"] = json!(false);
                if body["_node"].is_object() {
                    body["_node"]["authoring_status"] = json!("unverified");
                }
            }
            if (body["enabled"] == true || activating)
                && !oas_domain::site_node::trial_passed(&body, &body["_node"])
            {
                return Err(oas_domain::site_node::failure(
                    if body["_node"].is_object() {
                        "SITE_NODE_NOT_READY"
                    } else {
                        "SITE_NODE_REQUIRED"
                    },
                ));
            }
            // Any explicit edit fences an in-flight learning/repair publisher.
            body["_flow"]["task"] = Value::Null;
            if ["learning", "repairing"].contains(&body["_flow"]["state"].as_str().unwrap_or("")) {
                body["_flow"]["state"] = json!("unverified");
            }
        }
        for field in ["secret", "secret_action", "expected_version"] {
            body.as_object_mut().unwrap().remove(field);
        }
        body["id"] = json!(key);
        body["version"] = json!(version);
        body["project_id"] = json!(pid);
        body["scope"] = json!(scope(pid));
        body["created_at"] = old
            .as_ref()
            .and_then(|v| v.get("created_at"))
            .cloned()
            .unwrap_or(json!(Utc::now()));
        body["updated_at"] = json!(Utc::now());
        sqlx::query("INSERT INTO site_resources(id,project_id,kind,version,body,secret) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET body=EXCLUDED.body,version=EXCLUDED.version,secret=EXCLUDED.secret,updated_at=now()")
            .bind(key).bind(pid).bind(kind).bind(version).bind(&body).bind(secret).execute(&mut *tx).await.map_err(write_error)?;
        Ok(body)
    }
    pub async fn site_archive(
        &self,
        project_id: Option<Uuid>,
        kind: &str,
        key: &str,
        version: i64,
    ) -> Result<()> {
        let pid = project_id;
        let key = uuid(key)?;
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, pid).await?;
        let old = current(&mut tx, pid, kind, key).await?;
        if old["version"] != version {
            return Err(conflict());
        }
        let role = if kind == "categories" {
            "category_id"
        } else {
            "account_id"
        };
        if kind!="pages" && sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM site_resources WHERE kind='pages' AND NOT archived AND lower(body->>$1)=$2)")
            .bind(role).bind(key.to_string()).fetch_one(&mut *tx).await.map_err(db)? {
            return Err(Error::new("RESOURCE_IN_USE",409,"此配置仍有关联网页。","This resource is still referenced by webpages."));
        }
        sqlx::query("UPDATE site_resources SET archived=true,version=version+1,updated_at=now() WHERE project_id IS NOT DISTINCT FROM $1 AND id=$2")
            .bind(pid).bind(key).execute(&mut *tx).await.map_err(db)?;
        if kind == "accounts" {
            sqlx::query("UPDATE site_sessions SET state='expired',generation=generation+1,profile=NULL,lease_id=NULL,lease_until=NULL,lease_project_id=NULL WHERE project_id IS NOT DISTINCT FROM $1 AND account_id=$2")
                .bind(pid).bind(key).execute(&mut *tx).await.map_err(db)?;
        }
        tx.commit().await.map_err(db)?;
        Ok(())
    }
    pub async fn site_task_create(
        &self,
        project_id: Option<Uuid>,
        kind: &str,
        administrator: &str,
        input: Value,
    ) -> Result<Value> {
        self.create_bound_task(project_id, kind, administrator, input, None)
            .await
    }
    pub async fn create_bound_task(
        &self,
        project_id: Option<Uuid>,
        kind: &str,
        administrator: &str,
        input: Value,
        session: Option<&str>,
    ) -> Result<Value> {
        if !["analysis", "login", "trial"].contains(&kind) {
            return Err(Error::invalid("kind"));
        }
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, project_id).await?;
        let key = Uuid::new_v4();
        let expires = Utc::now()
            + Duration::seconds(if kind == "login" {
                sites::LOGIN_TTL_SECONDS
            } else {
                sites::TASK_TTL_SECONDS
            });
        sqlx::query("INSERT INTO site_tasks(id,project_id,kind,administrator,body,expires_at,creator_session_hash) VALUES($1,$2,$3,$4,$5,$6,$7)")
            .bind(key).bind(project_id).bind(kind).bind(administrator).bind(&input).bind(expires).bind(session.filter(|_|kind=="login").map(crate::crypto::hash)).execute(&mut *tx).await.map_err(db)?;
        tx.commit().await.map_err(db)?;
        self.site_task(project_id, &key.to_string(), administrator)
            .await
    }
    pub async fn site_task(
        &self,
        project_id: Option<Uuid>,
        key: &str,
        administrator: &str,
    ) -> Result<Value> {
        let row=sqlx::query("SELECT id,kind,state,body,result,error,confirmed,expires_at,created_at FROM site_tasks WHERE project_id IS NOT DISTINCT FROM $1 AND id=$2 AND administrator=$3")
            .bind(project_id).bind(uuid(key)?).bind(administrator).fetch_optional(&self.pool).await.map_err(db)?.ok_or_else(missing)?;
        if let Some(result) = row.get::<Option<Value>, _>("result") {
            self.site_check_access(project_id, &result["_access"], false)
                .await?;
        }
        if ["complete", "error", "cancelled", "expired"]
            .contains(&row.get::<String, _>("state").as_str())
        {
            self.site_node_finish_trial(project_id, key).await?;
        }
        Ok(
            json!({"id":row.get::<Uuid,_>("id"),"project_id":project_id,"scope":scope(project_id),"kind":row.get::<String,_>("kind"),"state":row.get::<String,_>("state"),
            "input":row.get::<Value,_>("body"),"result":row.get::<Option<Value>,_>("result"),"error":row.get::<Option<Value>,_>("error"),
            "confirmed":row.get::<Option<Value>,_>("confirmed"),"expires_at":row.get::<DateTime<Utc>,_>("expires_at"),"created_at":row.get::<DateTime<Utc>,_>("created_at")}),
        )
    }
    pub async fn session_site_task(
        &self,
        project: Option<Uuid>,
        key: &str,
        session: &str,
    ) -> Result<Value> {
        let user=sqlx::query_scalar::<_,String>("SELECT t.administrator FROM site_tasks t JOIN sessions s ON (s.username=t.administrator OR (t.kind='repair' AND t.administrator='system:site-repair')) AND s.token_hash=$3 AND s.expires_at>now() WHERE t.project_id IS NOT DISTINCT FROM $1 AND t.id=$2 AND (t.kind<>'login' OR t.creator_session_hash=s.token_hash)")
            .bind(project).bind(uuid(key)?).bind(crate::crypto::hash(session)).fetch_optional(&self.pool).await.map_err(db)?.ok_or_else(missing)?;
        self.site_task(project, key, &user).await
    }
    pub async fn site_task_update(
        &self,
        project_id: Option<Uuid>,
        key: &str,
        state: &str,
        result: Option<Value>,
        error: Option<Value>,
    ) -> Result<bool> {
        let changed=sqlx::query("UPDATE site_tasks SET state=$3,result=COALESCE($4,result),error=$5,updated_at=now() WHERE project_id IS NOT DISTINCT FROM $1 AND id=$2 AND state NOT IN ('cancelled','expired','error','complete') AND expires_at>now()")
            .bind(project_id).bind(uuid(key)?).bind(state).bind(result).bind(error).execute(&self.pool).await.map_err(db)?.rows_affected();
        if changed == 1 && ["complete", "error", "cancelled", "expired"].contains(&state) {
            self.site_node_finish_trial(project_id, key).await?;
        }
        Ok(changed == 1)
    }
    pub async fn site_task_cancel(
        &self,
        owner: Option<Uuid>,
        key: &str,
        session: &str,
    ) -> Result<(Value, Option<Value>)> {
        let task_id = uuid(key)?;
        let session_hash = crate::crypto::hash(session);
        // Cancellation of a private login is a creator-session operation. The
        // resource grant that gates reading results may already be revoked.
        let mut tx = self.pool.begin().await.map_err(db)?;
        let row=sqlx::query(
            "SELECT t.state,t.expires_at,t.created_at,CASE WHEN b.id IS NOT NULL THEN t.result->'handle' END AS handle
             FROM site_tasks t JOIN sessions s ON s.token_hash=t.creator_session_hash AND s.username=t.administrator
             LEFT JOIN browser_jobs b ON b.id=(t.result#>>'{handle,job_id}')::uuid
                 AND b.owner=t.result#>>'{handle,owner}' AND b.pod_uid=t.result#>>'{handle,node,uid}'
                 AND b.body->>'request_id'=t.id::text AND b.body->'site_binding'=t.result#>'{handle,binding}'
             WHERE t.id=$1 AND t.project_id IS NOT DISTINCT FROM $2 AND t.kind='login'
               AND s.token_hash=$3 AND s.expires_at>now() FOR UPDATE OF t FOR SHARE OF s")
            .bind(task_id).bind(owner).bind(&session_hash).fetch_optional(&mut *tx).await.map_err(db)?;
        if let Some(row) = row {
            let mut state: String = row.get("state");
            if matches!(state.as_str(), "pending" | "running" | "waiting_user") {
                sqlx::query("UPDATE site_tasks SET state='cancelled',updated_at=now() WHERE id=$1")
                    .bind(task_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(db)?;
                state = "cancelled".into();
            }
            let cleanup: Option<Value> = if state == "cancelled" {
                row.get("handle")
            } else {
                None
            };
            let receipt = json!({"id":task_id,"project_id":owner,"scope":scope(owner),"kind":"login","state":state,
                "input":{},"result":null,"error":null,"confirmed":null,
                "expires_at":row.get::<DateTime<Utc>,_>("expires_at"),"created_at":row.get::<DateTime<Utc>,_>("created_at")});
            tx.commit().await.map_err(db)?;
            return Ok((receipt, cleanup));
        }
        tx.commit().await.map_err(db)?;
        // Other management tasks retain their original result and access policy.
        let task = self.session_site_task(owner, key, session).await?;
        if task["kind"] == "login" {
            return Err(missing());
        }
        sqlx::query("UPDATE site_tasks SET state='cancelled',updated_at=now() WHERE project_id IS NOT DISTINCT FROM $1 AND id=$2 AND kind<>'login' AND state IN ('pending','running','waiting_user')")
            .bind(owner).bind(task_id).execute(&self.pool).await.map_err(db)?;
        self.site_node_finish_trial(owner, key).await?;
        Ok((self.session_site_task(owner, key, session).await?, None))
    }
    pub async fn site_confirm(
        &self,
        project_id: Option<Uuid>,
        task: &str,
        administrator: &str,
        input: Value,
    ) -> Result<Value> {
        let pid = project_id;
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, pid).await?;
        let row=sqlx::query("SELECT state,confirmed,result FROM site_tasks WHERE project_id IS NOT DISTINCT FROM $1 AND id=$2 AND administrator=$3 AND kind='analysis' FOR UPDATE")
            .bind(pid).bind(uuid(task)?).bind(administrator).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        if row.get::<String, _>("state") != "complete" {
            return Err(conflict());
        }
        let observed: Value = row.get::<Option<Value>, _>("result").ok_or_else(conflict)?;
        check_grants(&mut tx, pid, &observed["_access"], false).await?;
        if let Some(receipt) = row.get::<Option<Value>, _>("confirmed") {
            return Ok(receipt);
        }
        if input["page"]["url"] != observed["page"]["url"] {
            return Err(Error::invalid("url"));
        }
        let mut page = input["page"].clone();
        let category = if input["category_id"].is_string() {
            let existing = current(
                &mut tx,
                pid,
                "categories",
                uuid(input["category_id"].as_str().unwrap())?,
            )
            .await?;
            if existing["version"] != input["category_version"] {
                return Err(conflict());
            }
            existing
        } else {
            self.site_save_in(&mut tx, pid, "categories", None, input["category"].clone())
                .await?
        };
        page["category_id"] = category["id"].clone();
        let page = self.site_save_in(&mut tx, pid, "pages", None, page).await?;
        let page = page_view(&mut tx, pid, page).await?;
        let receipt = json!({"category":category,"page":page});
        sqlx::query(
            "UPDATE site_tasks SET confirmed=$3,updated_at=now() WHERE project_id IS NOT DISTINCT FROM $1 AND id=$2",
        )
        .bind(pid)
        .bind(uuid(task)?)
        .bind(&receipt)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
        tx.commit().await.map_err(db)?;
        Ok(receipt)
    }
    pub async fn site_checkout(
        &self,
        project_id: Option<Uuid>,
        origin: &str,
        account_id: &str,
        manual: bool,
        lease: &str,
        ttl_ms: u64,
    ) -> Result<Value> {
        let pid = project_id;
        let aid = uuid(account_id)?;
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, pid).await?;
        let account = visible(&mut tx, pid, "accounts", aid).await?;
        let account_owner = account["project_id"].as_str().map(uuid).transpose()?;
        if account["enabled"] != true {
            return Err(sites::authentication());
        }
        let version = account["credential_version"].as_i64().unwrap_or(1);
        sqlx::query("INSERT INTO site_sessions(id,project_id,origin,account_id,account_version) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING")
            .bind(Uuid::new_v4()).bind(account_owner).bind(origin).bind(aid).bind(version).execute(&mut *tx).await.map_err(db)?;
        let row=sqlx::query("SELECT id,state,account_version,generation,profile,identity,lease_until FROM site_sessions WHERE project_id IS NOT DISTINCT FROM $1 AND origin=$2 AND account_id=$3 FOR UPDATE")
            .bind(account_owner).bind(origin).bind(aid).fetch_one(&mut *tx).await.map_err(db)?;
        if row
            .get::<Option<DateTime<Utc>>, _>("lease_until")
            .is_some_and(|v| v > Utc::now())
        {
            return Err(Error::new(
                "SITE_SESSION_BUSY",
                429,
                "此站点账号正在使用，请稍后重试。",
                "This site account is in use. Try again shortly.",
            ));
        }
        if !manual
            && (row.get::<String, _>("state") != "authenticated"
                || row.get::<i64, _>("account_version") != version)
        {
            return Err(sites::authentication());
        }
        let sid: Uuid = row.get("id");
        sqlx::query("UPDATE site_sessions SET lease_id=$2,lease_until=now()+make_interval(secs=>$3),account_version=$4,lease_project_id=$5 WHERE id=$1")
            .bind(sid).bind(uuid(lease)?).bind(if manual{900.0}else{ttl_ms.clamp(1000,oas_domain::request_timeouts::MAX_MS + oas_domain::request_timeouts::JOB_GRACE_MS) as f64/1000.0}).bind(version).bind(pid).execute(&mut *tx).await.map_err(db)?;
        let profile = if row.get::<i64, _>("account_version") == version {
            row.get::<Option<Vec<u8>>, _>("profile")
                .map(|s| self.secrets.decrypt(&s))
                .transpose()?
        } else {
            None
        };
        let secret = sqlx::query_scalar::<_, Option<Vec<u8>>>(
            "SELECT secret FROM site_resources WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2",
        )
        .bind(aid)
        .bind(account_owner)
        .fetch_one(&mut *tx)
        .await
        .map_err(db)?
        .map(|s| self.secrets.decrypt(&s))
        .transpose()?;
        tx.commit().await.map_err(db)?;
        Ok(
            json!({"id":sid,"account_project_id":account_owner,"generation":row.get::<i64,_>("generation"),"credential_version":version,"account":account,
            "profile":profile,"identity":row.get::<Value,_>("identity"),"secret":secret,"lease_id":lease}),
        )
    }
    pub async fn site_lease_valid(
        &self,
        project_id: Option<Uuid>,
        session: &Value,
    ) -> Result<bool> {
        if session["id"].is_null() {
            return Ok(true);
        }
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM site_sessions s JOIN site_resources a ON a.id=s.account_id WHERE s.lease_project_id IS NOT DISTINCT FROM $1 AND s.project_id IS NOT DISTINCT FROM a.project_id AND (a.project_id IS NULL OR a.project_id=$1) AND ($1::uuid IS NULL OR EXISTS(SELECT 1 FROM resources p WHERE p.id=$1 AND NOT p.archived)) AND s.id=$2 AND s.lease_id=$3 AND s.generation=$4 AND s.lease_until>now() AND a.body->>'enabled'='true' AND NOT a.archived AND s.account_version=(a.body->>'credential_version')::bigint)")
            .bind(project_id).bind(uuid(session["id"].as_str().unwrap_or(""))?).bind(uuid(session["lease_id"].as_str().unwrap_or(""))?)
            .bind(session["generation"].as_i64().unwrap_or(0)).fetch_one(&self.pool).await.map_err(db)
    }
    pub(crate) async fn site_discard(
        &self,
        caller: Option<Uuid>,
        binding: &Value,
        expired: bool,
    ) -> Result<()> {
        self.site_release_authorized(caller, binding, None, None, expired, &Default::default())
            .await
    }
    #[cfg(feature = "database-tests")]
    pub async fn site_release(
        &self,
        project_id: Option<Uuid>,
        session: &Value,
        profile: Option<Value>,
        identity: Option<Value>,
        expired: bool,
    ) -> Result<()> {
        self.site_release_authorized(
            project_id,
            session,
            profile,
            identity,
            expired,
            &Default::default(),
        )
        .await
    }
    pub(crate) async fn site_release_authorized(
        &self,
        project_id: Option<Uuid>,
        session: &Value,
        mut profile: Option<Value>,
        mut identity: Option<Value>,
        expired: bool,
        authority: &crate::site_authority::SiteAuthority,
    ) -> Result<()> {
        if session["id"].is_null() {
            return Ok(());
        }
        let pid = project_id;
        let mut tx = self.pool.begin().await.map_err(db)?;
        let saving = profile.is_some() || identity.is_some();
        let mut denied = None;
        if saving {
            if let Err(error) = authority.verify(&mut tx, pid).await {
                denied = Some(error);
            }
            if denied.is_none()
                && let Some(page_id) = session["page_id"].as_str()
            {
                let page = visible(&mut tx, pid, "pages", uuid(page_id)?).await;
                if page.as_ref().map_or(true, |p| {
                    p["enabled"] != true && session["administration"] != true
                        || p["version"] != session["page_version"]
                        || p["account_id"] != session["account_id"]
                }) {
                    denied = Some(revoked());
                }
            }
            if denied.is_some() {
                profile = None;
                identity = None;
            }
            if let Some(proof) = identity.as_mut() {
                // A reusable account snapshot verifies the stable identity at its origin.
                // Document IDs and private page paths belong only to the originating task.
                *proof = json!({"expected":proof["expected"],"selector":proof["selector"]});
            }
        }
        let blob = profile.map(|v| self.secrets.encrypt(&v)).transpose()?;
        let changed=sqlx::query("UPDATE site_sessions SET profile=CASE WHEN $7 THEN NULL ELSE COALESCE($5,profile) END,identity=COALESCE($6,identity),state=CASE WHEN $7 THEN 'expired' WHEN $6 IS NOT NULL THEN 'authenticated' ELSE state END,verified_at=CASE WHEN $6 IS NOT NULL THEN now() ELSE verified_at END,lease_id=NULL,lease_until=NULL,lease_project_id=NULL WHERE lease_project_id IS NOT DISTINCT FROM $1 AND id=$2 AND lease_id=$3 AND generation=$4 AND lease_until>now()")
            .bind(project_id).bind(uuid(session["id"].as_str().unwrap_or(""))?).bind(uuid(session["lease_id"].as_str().unwrap_or(""))?)
            .bind(session["generation"].as_i64().unwrap_or(0)).bind(blob).bind(identity).bind(expired).execute(&mut *tx).await.map_err(db)?.rows_affected();
        tx.commit().await.map_err(db)?;
        if let Some(error) = denied {
            return Err(error);
        }
        if saving && changed != 1 {
            Err(Error::new(
                "SITE_ACCESS_REVOKED",
                403,
                "网页授权已变化，会话未回写。",
                "The webpage authorization changed. The session was not saved.",
            ))
        } else {
            Ok(())
        }
    }
    pub async fn site_recover(&self) -> Result<()> {
        sqlx::query("UPDATE browser_jobs SET body=jsonb_set(body,'{expires_at}','0') WHERE body->>'site'='true'")
            .execute(&self.pool).await.map_err(db)?;
        sqlx::query("UPDATE site_tasks SET state='expired',updated_at=now() WHERE state IN ('pending','running','waiting_user') AND NOT (kind='repair' AND state='pending')")
            .execute(&self.pool).await.map_err(db)?;
        sqlx::query("UPDATE site_resources p SET body=jsonb_set(jsonb_set(p.body,'{_flow,state}','\"blocked\"'),'{_flow,error}','{\"code\":\"SITE_WORKER_RESTARTED\",\"message\":\"执行服务重启，请重新试查 / Executor restarted; run another trial.\"}'),updated_at=now() WHERE p.kind='pages' AND p.body#>>'{_flow,state}' IN ('learning','repairing') AND EXISTS(SELECT 1 FROM site_tasks t WHERE t.id::text=p.body#>>'{_flow,task}' AND t.state='expired')")
            .execute(&self.pool).await.map_err(db)?;
        sqlx::query("UPDATE site_sessions SET lease_id=NULL,lease_until=NULL,lease_project_id=NULL,generation=generation+1 WHERE lease_id IS NOT NULL")
            .execute(&self.pool).await.map_err(db)?;
        Ok(())
    }
    pub async fn site_accept_method(
        &self,
        project_id: Option<Uuid>,
        task: &Value,
    ) -> Result<Value> {
        if !sites::method_eligible(&task["result"]) {
            return Err(conflict());
        }
        let pid = project_id;
        let mut tx = self.pool.begin().await.map_err(db)?;
        project(&mut tx, pid).await?;
        let result = &task["result"];
        check_grants(&mut tx, pid, &result["_access"], true).await?;
        let key = uuid(
            result["page_id"]
                .as_str()
                .ok_or_else(|| Error::invalid("page_id"))?,
        )?;
        let mut page = current(&mut tx, pid, "pages", key).await?;
        if page["version"] != result["page_version"] {
            return Err(conflict());
        }
        // Document-bound element IDs are diagnostic evidence, never replayed.
        page["method"] = json!({"question":task["input"]["query"],"parameters":result["parameters"],"constraints":result["constraints"],
            "queries":result["queries"].as_array().into_iter().flatten().map(|r|json!({"parameters":r["parameters"],"constraints":r["constraints"]})).collect::<Vec<_>>(),
            "verified_at":Utc::now(),"checks":["response_ownership","result_conditions","visible_material"]});
        sqlx::query(
            "UPDATE site_resources SET body=$3,updated_at=now() WHERE project_id IS NOT DISTINCT FROM $1 AND id=$2",
        )
        .bind(pid)
        .bind(key)
        .bind(&page)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
        tx.commit().await.map_err(db)?;
        self.site_resource(project_id, "pages", page["id"].as_str().unwrap())
            .await
    }
}
fn resources_account(rows: &[sqlx::postgres::PgRow], key: Option<&str>) -> Option<Value> {
    rows.iter().find_map(|r| {
        let body: Value = r.get("body");
        (r.get::<String, _>("kind") == "accounts" && body["id"].as_str() == key).then_some(body)
    })
}
async fn key_is_present(connection: &mut PgConnection, key: Uuid) -> Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM site_resources WHERE id=$1)")
        .bind(key)
        .fetch_one(connection)
        .await
        .map_err(db)
}
