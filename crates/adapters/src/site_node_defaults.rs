use crate::repository::{Repository, db};
use oas_domain::{Error, Result, site_node, sites};
use serde_json::{Value, json};
use sqlx::Row;
use std::collections::HashMap;
use uuid::Uuid;

const CATALOG: &str = include_str!("../../../assets/query-nodes/catalog.json");
const SCRIPTS: [(&str, &str); 9] = [
    (
        "us_fred",
        include_str!("../../../assets/query-nodes/scripts/us_fred.js"),
    ),
    (
        "us_nws",
        include_str!("../../../assets/query-nodes/scripts/us_nws.js"),
    ),
    (
        "cn_12306",
        include_str!("../../../assets/query-nodes/scripts/cn_12306.js"),
    ),
    (
        "cn_nmc",
        include_str!("../../../assets/query-nodes/scripts/cn_nmc.js"),
    ),
    (
        "cn_weather",
        include_str!("../../../assets/query-nodes/scripts/cn_weather.js"),
    ),
    (
        "cn_eastmoney",
        include_str!("../../../assets/query-nodes/scripts/cn_eastmoney.js"),
    ),
    (
        "cn_cninfo",
        include_str!("../../../assets/query-nodes/scripts/cn_cninfo.js"),
    ),
    (
        "us_sec",
        include_str!("../../../assets/query-nodes/scripts/us_sec.js"),
    ),
    (
        "cn_csair",
        include_str!("../../../assets/query-nodes/scripts/cn_csair.js"),
    ),
];

fn field_contract(fields: &Value) -> Vec<Value> {
    let mut fields = fields
        .as_array()
        .into_iter()
        .flatten()
        .map(|field| {
            json!({"key":field["key"],"type":field["type"],"required":field["required"]==true,
        "choices":if field["type"]=="enum"{field["choices"].clone()}else{Value::Null}})
        })
        .collect::<Vec<_>>();
    fields.sort_by(|a, b| a["key"].as_str().cmp(&b["key"].as_str()));
    fields
}

pub(crate) fn matches_builtin(page: &Value, source: &str) -> bool {
    if !page["project_id"].is_null() || page["protected"] == true || !page["account_id"].is_null() {
        return false;
    }
    let Ok(catalog) = serde_json::from_str::<Value>(CATALOG) else {
        return false;
    };
    catalog["pages"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|entry| {
            entry["url"] == page["url"]
                && entry["country"] == page["country"]
                && field_contract(&entry["fields"]) == field_contract(&page["fields"])
                && SCRIPTS
                    .iter()
                    .any(|(key, code)| entry["key"] == *key && *code == source)
        })
}

fn samples(entry: &Value) -> Result<Value> {
    let mut samples = entry["samples"].clone();
    if let Some(offsets) = entry["sample_date_offsets"].as_array() {
        let rows = samples
            .as_array_mut()
            .filter(|rows| rows.len() == offsets.len())
            .ok_or_else(Error::internal)?;
        let today = chrono::Utc::now().date_naive();
        for (row, offset) in rows.iter_mut().zip(offsets) {
            for (key, days) in offset.as_object().ok_or_else(Error::internal)? {
                if !entry["fields"].as_array().is_some_and(|fields| {
                    fields
                        .iter()
                        .any(|f| f["key"] == *key && f["type"] == "date")
                }) {
                    return Err(Error::internal());
                }
                let days = days
                    .as_i64()
                    .filter(|days| (1..=366).contains(days))
                    .ok_or_else(Error::internal)?;
                row[key] = json!(
                    today
                        .checked_add_signed(chrono::Duration::days(days))
                        .ok_or_else(Error::internal)?
                        .to_string()
                );
            }
        }
    }
    Ok(samples)
}

fn sample_queries(entry: &Value, samples: &Value) -> Value {
    let Some(template) = entry["query_template"].as_str() else {
        return json!([]);
    };
    json!(
        samples
            .as_array()
            .into_iter()
            .flatten()
            .map(|sample| {
                let mut question = template.to_owned();
                for (key, value) in sample.as_object().into_iter().flatten() {
                    question = question.replace(
                        &format!("{{{key}}}"),
                        value
                            .as_str()
                            .map(str::to_owned)
                            .unwrap_or_else(|| value.to_string())
                            .as_str(),
                    );
                }
                question
            })
            .collect::<Vec<_>>()
    )
}

fn acceptance_cases(entry: &Value, samples: &Value) -> Value {
    let queries = sample_queries(entry, samples);
    let mut cases = entry["acceptance_cases"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for case in &mut cases {
        if let Some(index) = case["sample_index"].as_u64() {
            case["query"] = queries[index as usize].clone();
            case.as_object_mut().unwrap().remove("sample_index");
        }
    }
    json!(cases)
}

pub(crate) fn builtin_sample_queries(page: &Value, source: &str, samples: &Value) -> Option<Value> {
    if !matches_builtin(page, source) {
        return None;
    }
    let catalog: Value = serde_json::from_str(CATALOG).ok()?;
    let entry = catalog["pages"]
        .as_array()?
        .iter()
        .find(|entry| entry["url"] == page["url"])?;
    Some(sample_queries(entry, samples))
}

impl Repository {
    /// The durable marker survives resource deletion. Initialization is atomic,
    /// and a restart never recreates defaults removed by an administrator.
    pub async fn initialize_site_nodes(&self) -> Result<()> {
        let mut tx = self.pool.begin().await.map_err(db)?;
        let claimed=sqlx::query("INSERT INTO settings(name,version,body) VALUES('builtin-site-nodes',1,'{\"initialized\":true}') ON CONFLICT DO NOTHING RETURNING name")
            .fetch_optional(&mut *tx).await.map_err(db)?.is_some();
        if !claimed {
            tx.commit().await.map_err(db)?;
            return Ok(());
        }
        let catalog: Value = serde_json::from_str(CATALOG).map_err(|_| Error::internal())?;
        let mut categories = HashMap::new();
        for category in catalog["categories"]
            .as_array()
            .ok_or_else(Error::internal)?
        {
            let existing=sqlx::query("SELECT id FROM site_resources WHERE project_id IS NULL AND kind='categories' AND NOT archived AND body->>'name'=$1 LIMIT 1 FOR SHARE")
                .bind(category["name"].as_str()).fetch_optional(&mut *tx).await.map_err(db)?;
            let id = if let Some(row) = existing {
                row.get::<Uuid, _>("id")
            } else {
                let id = Uuid::new_v4();
                let body = json!({"id":id,"version":1,"name":category["name"],"description":category["description"],"project_id":null,"scope":"public","created_at":chrono::Utc::now(),"updated_at":chrono::Utc::now()});
                sqlx::query("INSERT INTO site_resources(id,project_id,kind,version,body) VALUES($1,NULL,'categories',1,$2)").bind(id).bind(body).execute(&mut *tx).await.map_err(db)?;
                id
            };
            categories.insert(category["key"].as_str().unwrap().to_owned(), id);
        }
        for entry in catalog["pages"].as_array().ok_or_else(Error::internal)? {
            let existing:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM site_resources WHERE project_id IS NULL AND kind='pages' AND body->>'url'=$1)")
                .bind(entry["url"].as_str()).fetch_one(&mut *tx).await.map_err(db)?;
            if existing {
                continue;
            }
            let key = entry["key"].as_str().ok_or_else(Error::internal)?;
            let source = SCRIPTS
                .iter()
                .find(|(name, _)| *name == key)
                .ok_or_else(Error::internal)?
                .1;
            site_node::validate_source(source)?;
            let mut body = json!({"name":entry["name"],"url":entry["url"],"country":entry["country"],"category_id":categories[entry["category"].as_str().unwrap()],
                "fields":entry["fields"],"enabled":false,"protected":false,"account_id":null,"allowed_origins":entry["allowed_origins"],"login_origins":[]});
            sites::validate("pages", &body)?;
            let samples = samples(entry)?;
            for sample in samples.as_array().unwrap() {
                site_node::validate_sample(&body, sample)?;
            }
            body["_node"] = json!({"version":1,"source":source,"sha256":crate::crypto::hash(source),"sdk_version":site_node::SDK_VERSION,
                "definition":site_node::definition(&body),"input_schema":site_node::input_schema(&body),"description":entry["description"],"sample_queries":sample_queries(entry,&samples),
                "requested_outputs":entry["requested_outputs"],"samples":samples,"scope":entry["scope"],"acceptance_cases":acceptance_cases(entry,&samples),"acceptance":null,"health":{"state":"untested","failures":0},"authoring_status":entry["authoring_status"],
                "state":"pending_trial","epoch":0,"trial":null,"last_run":null,"builtin":true});
            let id = Uuid::new_v4();
            body["id"] = json!(id);
            body["version"] = json!(1);
            body["project_id"] = Value::Null;
            body["scope"] = json!("public");
            body["created_at"] = json!(chrono::Utc::now());
            body["updated_at"] = body["created_at"].clone();
            body["_flow"] = json!({"state":"unverified","generation":0,"recipes":[]});
            sqlx::query("INSERT INTO site_resources(id,project_id,kind,version,body) VALUES($1,NULL,'pages',1,$2)").bind(id).bind(body).execute(&mut *tx).await.map_err(db)?;
        }
        tx.commit().await.map_err(db)
    }
}
