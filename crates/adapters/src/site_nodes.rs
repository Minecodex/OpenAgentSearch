use crate::repository::{Repository, db, missing};
use oas_domain::{Error, Result, site_node, sites};
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

pub(crate) fn view(page: &mut Value) {
    let Some(node) = page.as_object_mut().and_then(|p| p.remove("_node")) else {
        return;
    };
    if !node.is_object() {
        return;
    }
    let state = if site_node::contract_matches(page, &node) {
        match node["state"].as_str().unwrap_or("pending_trial") {
            "ready" => "pending_trial",
            "trial_passed" if !site_node::trial_passed(page, &node) => "pending_trial",
            state => state,
        }
    } else {
        "stale"
    };
    let can_enable = site_node::trial_passed(page, &node);
    page["node"] = json!({"version":node["version"],"sha256":node["sha256"],"sdk_version":node["sdk_version"],"state":state,"can_enable":can_enable,"can_trial":state!="stale"&&state!="testing","trial":node["trial"],"last_trial":node["last_trial"],
        "description":node["description"],"requested_outputs":node["requested_outputs"],"samples":node["samples"],"sample_queries":node.get("sample_queries").cloned().unwrap_or(json!([])),
        "authoring_status":node["authoring_status"],"contract_validation":"valid","business_validation":"platform_model",
        "scope":node["scope"],"acceptance_cases":node.get("acceptance_cases").filter(|v|v.is_array()).cloned().unwrap_or(json!([])),"acceptance":node["acceptance"],"health":node["health"],
        "last_run":if node["last_run"].is_object(){json!({"status":node["last_run"]["status"],"error_code":node["last_run"]["error"]["code"],"finished_at":node["last_run"]["finished_at"]})}else{Value::Null},"builtin":node["builtin"]==true});
}

impl Repository {
    pub async fn site_node(&self, owner: Option<Uuid>, page_id: &str) -> Result<Value> {
        let page = self.site_resource(owner, "pages", page_id).await?;
        let node: Option<Value>=sqlx::query_scalar("SELECT body->'_node' FROM site_resources WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind='pages' AND NOT archived")
            .bind(Uuid::parse_str(page_id).map_err(|_|missing())?).bind(owner).fetch_optional(&self.pool).await.map_err(db)?.flatten();
        Ok(json!({"page":page,"node":node}))
    }

    pub async fn site_node_save(
        &self,
        owner: Option<Uuid>,
        page_id: &str,
        input: Value,
    ) -> Result<Value> {
        oas_domain::validation::allowed_fields(
            &input,
            &[
                "expected_version",
                "source",
                "sdk_version",
                "description",
                "requested_outputs",
                "samples",
                "sample_queries",
                "authoring_status",
                "scope",
                "acceptance_cases",
            ],
        )?;
        let source = input["source"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= site_node::SOURCE_LIMIT)
            .ok_or_else(|| Error::invalid("source"))?
            .to_owned();
        if input
            .get("sdk_version")
            .is_some_and(|v| v != site_node::SDK_VERSION)
        {
            return Err(Error::invalid("sdk_version"));
        }
        let checked = source.clone();
        tokio::task::spawn_blocking(move || site_node::validate_source(&checked))
            .await
            .map_err(|_| Error::internal())??;
        let current = self.site_node(owner, page_id).await?;
        let mut input = input;
        if let Some(metadata) = site_node::metadata(&source)? {
            for key in [
                "description",
                "requested_outputs",
                "samples",
                "sample_queries",
                "scope",
                "acceptance_cases",
            ] {
                if input.get(key).is_none() && metadata.get(key).is_some() {
                    input[key] = metadata[key].clone();
                }
            }
        }
        for (key, default) in [
            ("sdk_version", json!(site_node::SDK_VERSION)),
            (
                "description",
                current["node"]
                    .get("description")
                    .cloned()
                    .unwrap_or(current["page"]["name"].clone()),
            ),
            (
                "requested_outputs",
                current["node"]
                    .get("requested_outputs")
                    .cloned()
                    .unwrap_or(json!(["查询结果与来源"])),
            ),
            (
                "samples",
                current["node"].get("samples").cloned().unwrap_or(json!([])),
            ),
        ] {
            if input.get(key).is_none() {
                input[key] = default;
            }
        }
        if input.get("sample_queries").is_none() {
            input["sample_queries"] = current["node"]
                .get("sample_queries")
                .filter(|v| v.as_array().is_some_and(|v| !v.is_empty()))
                .cloned()
                .or_else(|| {
                    crate::site_node_defaults::builtin_sample_queries(
                        &current["page"],
                        &source,
                        &input["samples"],
                    )
                })
                .unwrap_or(json!([]));
        }
        if input["sample_queries"].as_array().is_none_or(|a| {
            a.len() > 8
                || a.iter().any(|v| {
                    v.as_str()
                        .is_none_or(|s| s.trim().is_empty() || s.chars().count() > 2048)
                })
        }) {
            return Err(Error::invalid("sample_queries"));
        }
        for key in ["scope", "acceptance_cases"] {
            if input.get(key).is_none() {
                input[key] = current["node"][key].clone();
            }
        }
        if !input["scope"].is_null() && !oas_domain::site_acceptance::valid_scope(&input["scope"]) {
            return Err(Error::invalid("scope"));
        }
        if !input["acceptance_cases"].is_null() {
            oas_domain::site_acceptance::validate(&current["page"], &input["acceptance_cases"])?;
        }
        let outputs = input["requested_outputs"]
            .as_array()
            .filter(|a| {
                !a.is_empty()
                    && a.len() <= 32
                    && a.iter().all(|v| {
                        v.as_str()
                            .is_some_and(|s| !s.trim().is_empty() && s.len() <= 512)
                    })
            })
            .ok_or_else(|| Error::invalid("requested_outputs"))?;
        let description = input["description"]
            .as_str()
            .filter(|s| {
                !s.trim().is_empty()
                    && s.chars().count() <= 2000
                    && s.chars()
                        .all(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
            })
            .ok_or_else(|| Error::invalid("description"))?;
        let samples = input.get("samples").cloned().unwrap_or(json!([]));
        if samples.as_array().is_none_or(|a| a.len() > 8) {
            return Err(Error::invalid("samples"));
        }
        let author = input["authoring_status"].as_str().unwrap_or("unverified");
        if !["complete", "blocked", "incomplete", "unverified"].contains(&author) {
            return Err(Error::invalid("authoring_status"));
        }
        let mut tx = self.pool.begin().await.map_err(db)?;
        crate::sites::project(&mut tx, owner).await?;
        let mut page = self
            .node_locked(&mut tx, owner, page_id, &input["expected_version"])
            .await?;
        for field in ["allowed_origins", "login_origins"] {
            if page[field].is_null() {
                page[field] = json!([]);
            }
        }
        for sample in samples.as_array().unwrap() {
            site_node::validate_sample(&page, sample)?;
        }
        let epoch = page["_node"]["epoch"].as_u64().unwrap_or(0) + 1;
        page["_node"] = json!({"version":page["_node"]["version"].as_u64().unwrap_or(0)+1,"epoch":epoch,"source":source,"sha256":crate::crypto::hash(&source),
            "sdk_version":site_node::SDK_VERSION,"definition":site_node::definition(&page),"input_schema":site_node::input_schema(&page),
            "description":description,"requested_outputs":outputs,"samples":samples,"sample_queries":input["sample_queries"],"scope":input["scope"],"acceptance_cases":input["acceptance_cases"],"acceptance":null,"health":{"state":"untested","failures":0},"authoring_status":author,"state":"pending_trial","trial":null,"last_run":null,"builtin":page["_node"]["builtin"]==true||crate::site_node_defaults::matches_builtin(&page,&source)});
        page["enabled"] = json!(false);
        page["version"] = json!(page["version"].as_i64().unwrap() + 1);
        page["updated_at"] = json!(chrono::Utc::now());
        page["_flow"]["task"] = Value::Null;
        sqlx::query("UPDATE site_resources SET body=$2,version=$3,updated_at=now() WHERE id=$1")
            .bind(Uuid::parse_str(page_id).map_err(|_| missing())?)
            .bind(&page)
            .bind(page["version"].as_i64())
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        tx.commit().await.map_err(db)?;
        self.site_resource(owner, "pages", page_id).await
    }

    async fn node_locked(
        &self,
        tx: &mut sqlx::PgConnection,
        owner: Option<Uuid>,
        page_id: &str,
        version: &Value,
    ) -> Result<Value> {
        let page:Value=sqlx::query_scalar("SELECT body FROM site_resources WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind='pages' AND NOT archived FOR UPDATE")
            .bind(Uuid::parse_str(page_id).map_err(|_|missing())?).bind(owner).fetch_optional(tx).await.map_err(db)?.ok_or_else(missing)?;
        if version.as_i64().is_none() || page["version"] != *version {
            return Err(sites::conflict());
        }
        Ok(page)
    }

    pub async fn site_node_remove(
        &self,
        owner: Option<Uuid>,
        page_id: &str,
        version: i64,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        crate::sites::project(&mut tx, owner).await?;
        let mut page = self
            .node_locked(&mut tx, owner, page_id, &json!(version))
            .await?;
        page.as_object_mut().unwrap().remove("_node");
        page["enabled"] = json!(false);
        page["version"] = json!(version + 1);
        page["updated_at"] = json!(chrono::Utc::now());
        sqlx::query("UPDATE site_resources SET body=$2,version=$3,updated_at=now() WHERE id=$1")
            .bind(Uuid::parse_str(page_id).map_err(|_| missing())?)
            .bind(&page)
            .bind(version + 1)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        tx.commit().await.map_err(db)?;
        self.site_resource(owner, "pages", page_id).await
    }

    pub async fn site_node_load(
        &self,
        caller: Option<Uuid>,
        page_id: &str,
        administration: bool,
    ) -> Result<Value> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        crate::sites::project(&mut tx, caller).await?;
        let page:Value=sqlx::query_scalar("SELECT body FROM site_resources WHERE id=$1 AND (project_id IS NULL OR project_id=$2) AND kind='pages' AND NOT archived FOR SHARE")
            .bind(Uuid::parse_str(page_id).map_err(|_|missing())?).bind(caller).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        let node = &page["_node"];
        if !node.is_object() {
            return Err(site_node::failure("SITE_NODE_REQUIRED"));
        }
        if !site_node::contract_matches(&page, node) {
            return Err(site_node::failure("SITE_NODE_STALE"));
        }
        if !administration && node["health"]["state"] == "needs_user" {
            return Err(oas_domain::site_flow::human_required());
        }
        if !administration && node["health"]["state"] == "suspended" {
            return Err(site_node::failure("SITE_NODE_NOT_READY"));
        }
        if !administration && (page["enabled"] != true || !site_node::trial_passed(&page, node)) {
            return Err(site_node::failure("SITE_NODE_NOT_READY"));
        }
        let result =
            json!({"node":node,"page_version":page["version"],"origins":page["allowed_origins"]});
        tx.commit().await.map_err(db)?;
        Ok(result)
    }

    pub async fn site_node_result(&self, caller: Option<Uuid>, input: &Value) -> Result<Value> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        crate::sites::project(&mut tx, caller).await?;
        let id = Uuid::parse_str(input["page_id"].as_str().unwrap_or("")).map_err(|_| missing())?;
        let row=sqlx::query("SELECT body FROM site_resources WHERE id=$1 AND (project_id IS NULL OR project_id=$2) AND kind='pages' AND NOT archived FOR UPDATE")
            .bind(id).bind(caller).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        let mut page: Value = row.get("body");
        if page["version"] != input["page_version"]
            || page["_node"]["sha256"] != input["sha256"]
            || page["_node"]["epoch"].as_u64().unwrap_or(0) != input["epoch"].as_u64().unwrap_or(0)
        {
            return Err(sites::conflict());
        }
        // Shared script configuration must not retain another project's query
        // bodies or browser receipts. Full diagnostics use request permissions.
        let result = &input["result"];
        page["_node"]["last_run"] = json!({"status":result["status"].as_str(),"error":{"code":result["error"]["code"].as_str()},
            "request_id":result["request_id"].as_str().filter(|id|Uuid::parse_str(id).is_ok()),"sha256":input["sha256"],
            "contract":result["contract"].as_str(),"business":result["business"].as_str(),"failure_kind":result["failure_kind"],"finished_at":chrono::Utc::now()});
        if input["formal_trial"] != true
            && !matches!(input["result"]["status"].as_str(), Some("ready" | "empty"))
            && matches!(
                result["failure_kind"].as_str(),
                None | Some("script" | "source")
            )
        {
            let failures = page["_node"]["health"]["failures"].as_u64().unwrap_or(0) + 1;
            page["_node"]["health"] = json!({"state":if result["status"]=="requires_user"{"needs_user"}else if failures>=3{"suspended"}else{"degraded"},"failures":failures,"error_code":result["error"]["code"],"finished_at":chrono::Utc::now()});
            if failures >= 3 || result["status"] == "requires_user" {
                page["_node"]["acceptance"] = Value::Null;
                page["_node"]["trial"] = Value::Null;
                page["_node"]["state"] = json!("pending_trial");
            }
        } else if matches!(result["status"].as_str(), Some("ready" | "empty")) {
            page["_node"]["health"] = json!({"state":"healthy","failures":0});
        }
        sqlx::query("UPDATE site_resources SET body=$2,updated_at=now() WHERE id=$1")
            .bind(id)
            .bind(page)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        tx.commit().await.map_err(db)?;
        Ok(json!({"recorded":true}))
    }
}
