use super::fixture;
use oas_adapters::{crypto, providers::Providers};
use oas_application::{SiteInvocation, Transport};
use oas_domain::{SiteExecution, id};
use oas_runtime::Scheduler;
use serde_json::json;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

#[tokio::test]
async fn profile_commit_rechecks_rotated_business_key_and_ended_creator_session() {
    let (repo, project) = fixture().await;
    let pid = Some(Uuid::parse_str(&project).unwrap());
    let public = repo
        .site_save(
            None,
            "accounts",
            None,
            json!({"name":"Shared","username":"member"}),
        )
        .await
        .unwrap();
    let account = public["id"].as_str().unwrap();
    let origin = "https://forecast.example";
    let providers = Providers::new(repo.clone(), "synthetic-worker".into()).unwrap();
    for manual in [false, true] {
        let caller = if manual { None } else { pid };
        let mut snapshot = repo.site_admin_snapshot(caller).await.unwrap();
        let (cookie, _) = repo
            .login("site-storage", "site-storage-only")
            .await
            .unwrap();
        let job = id();
        let binding = repo
            .site_checkout(caller, origin, account, true, &job, 10000)
            .await
            .unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let mut handle = json!({"project_id":caller,"administration":manual,"manual":manual,"owner":providers.owner,"binding":binding,"job_id":job,"node":{"address":format!("http://{}",listener.local_addr().unwrap()),"uid":"fixture"}});
        if manual {
            let login = repo
                .create_bound_task(caller, "login", "site-storage", json!({}), Some(&cookie))
                .await
                .unwrap();
            repo.site_task_update(
                caller,
                login["id"].as_str().unwrap(),
                "waiting_user",
                None,
                None,
            )
            .await
            .unwrap();
            handle["_task"] = login["id"].clone();
            handle["_creator_session_hash"] = json!(crypto::hash(&cookie));
        } else {
            snapshot.site_execution = SiteExecution::Business;
            let fresh = repo.rotate(&project, 1).await.unwrap();
            snapshot
                .secrets
                .insert("project-auth".into(), json!({"api_key":fresh["api_key"]}));
        }
        let scheduler = Scheduler::default();
        let cancel = CancellationToken::new();
        let input = json!({"handle":handle,"input":{"save":true,"identity":{"selector":"#member","expected":"member"}}});
        let operation = providers.site(SiteInvocation {
            background: false,
            dispatched: None,
            action: "close",
            input: &input,
            snapshot: &snapshot,
            scheduler: &scheduler,
            request: &job,
            cancel: &cancel,
            deadline: tokio::time::Instant::now() + std::time::Duration::from_secs(4),
        });
        let rotate = async {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = [0; 1024];
            let mut received = String::new();
            while !received.contains("\"save\":true") {
                let n = socket.read(&mut buf).await.unwrap();
                assert!(n > 0 && received.len() < 16384);
                received.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
            if manual {
                repo.logout(&cookie).await.unwrap();
            } else {
                repo.rotate(&project, 2).await.unwrap();
            }
            let body = r#"{"profile":"stale-snapshot"}"#;
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            socket.write_all(reply.as_bytes()).await.unwrap();
        };
        let (result, _) = tokio::time::timeout(std::time::Duration::from_secs(8), async {
            tokio::join!(operation, rotate)
        })
        .await
        .unwrap();
        assert_eq!(
            result.unwrap_err().code,
            if manual { "NOT_FOUND" } else { "UNAUTHORIZED" }
        );
        let stored: (Option<Vec<u8>>, Option<Uuid>) =
            sqlx::query_as("SELECT profile,lease_id FROM site_sessions WHERE id=$1")
                .bind(Uuid::parse_str(binding["id"].as_str().unwrap()).unwrap())
                .fetch_one(&repo.pool)
                .await
                .unwrap();
        assert_eq!(stored, (None, None));
    }
}
