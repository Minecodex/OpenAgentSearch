use crate::repository::{db, missing};
use oas_domain::{Error, Result, SiteExecution, Snapshot};
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;

#[derive(Default)]
pub(crate) struct SiteAuthority {
    project_key_hash: Option<String>,
    login: Option<LoginAuthority>,
}
struct LoginAuthority {
    task: Uuid,
    session_hash: Option<String>,
    opening: bool,
    automatic: bool,
}
impl SiteAuthority {
    pub(crate) fn for_invocation(
        snapshot: &Snapshot,
        handle: &Value,
        opening: Option<&str>,
    ) -> Result<Self> {
        // Keep API keys and creator-session hashes inside the server. Handles
        // persisted in site_tasks/browser_jobs contain neither credential.
        let project_key_hash = match snapshot.site_execution {
            SiteExecution::Business => snapshot
                .secrets
                .get("project-auth")
                .map(|auth| {
                    auth["api_key"]
                        .as_str()
                        .map(crate::crypto::hash)
                        .ok_or_else(missing)
                })
                .transpose()?,
            SiteExecution::Administration { .. } => None,
        };
        let login = if let Some(task) = opening {
            Some(LoginAuthority {
                task: Uuid::parse_str(task).map_err(|_| missing())?,
                session_hash: None,
                opening: true,
                automatic: handle["automatic_login"] == true,
            })
        } else if handle["manual"] == true && handle["automatic_login"] == true {
            Some(LoginAuthority {
                task: handle["_task"]
                    .as_str()
                    .and_then(|s| Uuid::parse_str(s).ok())
                    .ok_or_else(missing)?,
                session_hash: None,
                opening: false,
                automatic: true,
            })
        } else if handle["manual"] == true {
            let task = handle["_task"]
                .as_str()
                .and_then(|s| Uuid::parse_str(s).ok())
                .ok_or_else(missing)?;
            let session = handle["_creator_session_hash"]
                .as_str()
                .ok_or_else(missing)?;
            Some(LoginAuthority {
                task,
                session_hash: Some(session.to_owned()),
                opening: false,
                automatic: false,
            })
        } else {
            None
        };
        Ok(Self {
            project_key_hash,
            login,
        })
    }

    pub(crate) async fn verify(&self, tx: &mut PgConnection, caller: Option<Uuid>) -> Result<()> {
        if let Some(hash) = &self.project_key_hash {
            let valid=sqlx::query_scalar::<_,Uuid>("SELECT k.project_id FROM project_keys k JOIN resources p ON p.id=k.project_id WHERE k.project_id=$1 AND k.key_hash=$2 AND NOT p.archived FOR SHARE OF p,k")
                .bind(caller).bind(hash).fetch_optional(&mut *tx).await.map_err(db)?;
            if valid.is_none() {
                return Err(Error::new(
                    "UNAUTHORIZED",
                    401,
                    "项目密钥无效。",
                    "Invalid project key.",
                ));
            }
        } else if let Some(caller) = caller {
            sqlx::query_scalar::<_,Uuid>("SELECT id FROM resources WHERE kind='projects' AND id=$1 AND NOT archived FOR SHARE")
                .bind(caller).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        }
        if let Some(login) = &self.login {
            if login.automatic {
                sqlx::query_scalar::<_,Uuid>("SELECT id FROM site_tasks WHERE id=$1 AND project_id IS NOT DISTINCT FROM $2 AND kind IN ('trial','repair') AND state='running' AND expires_at>now() FOR SHARE")
                    .bind(login.task).bind(caller).fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
                return Ok(());
            }
            sqlx::query_scalar::<_,Uuid>("SELECT t.id FROM site_tasks t JOIN sessions s ON s.token_hash=t.creator_session_hash AND s.username=t.administrator AND s.expires_at>now() WHERE t.id=$1 AND t.project_id IS NOT DISTINCT FROM $2 AND t.kind='login' AND t.expires_at>now() AND (($3 AND t.state IN ('pending','running')) OR (NOT $3 AND t.state='waiting_user' AND s.token_hash=$4)) FOR SHARE OF t,s")
                .bind(login.task).bind(caller).bind(login.opening).bind(&login.session_hash)
                .fetch_optional(&mut *tx).await.map_err(db)?.ok_or_else(missing)?;
        }
        Ok(())
    }
}
