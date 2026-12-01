use crate::repository::{Repository, db, missing};
use chrono::{DateTime, Utc};
use oas_domain::{Error, Result};
use serde_json::Value;
use uuid::Uuid;

impl Repository {
    /// Save only a current, non-superseded capability receipt. Default selection
    /// shares this transaction, so edits/archive and explicit selection win safely.
    pub async fn record_resource_test(&self, kind: &str, id: &str, receipt: &Value) -> Result<()> {
        let id = Uuid::parse_str(id).map_err(|_| missing())?;
        let version = receipt["resource_version"]
            .as_i64()
            .ok_or_else(|| Error::invalid("resource_version"))?;
        let started: DateTime<Utc> = serde_json::from_value(receipt["started_at"].clone())
            .map_err(|_| Error::invalid("started_at"))?;
        let mut tx = self.pool.begin().await.map_err(db)?;
        let saved = sqlx::query_scalar::<_, Value>(
            "UPDATE resources SET body=jsonb_set(body,'{last_test}',$4)
             WHERE id=$1 AND kind=$2 AND version=$3 AND NOT archived
               AND (body->'last_test'->>'started_at' IS NULL
                    OR (body->'last_test'->>'started_at')::timestamptz <= $5)
             RETURNING body",
        )
        .bind(id)
        .bind(kind)
        .bind(version)
        .bind(receipt)
        .bind(started)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db)?;
        if kind == "endpoints"
            && receipt["status"] == "success"
            && saved.is_some_and(|resource| {
                resource["kind"] == "model" && resource["availability"] == "available"
            })
        {
            // PostgreSQL rechecks this predicate after a competing update commits.
            // The first successful assignment advances the setting exactly once.
            sqlx::query(
                "UPDATE settings SET version=version+1,
                    body=jsonb_set(body,'{model_endpoint_id}',to_jsonb($1::text))
                 WHERE name='site-settings' AND body->>'model_endpoint_id' IS NULL",
            )
            .bind(id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        }
        tx.commit().await.map_err(db)
    }
}
