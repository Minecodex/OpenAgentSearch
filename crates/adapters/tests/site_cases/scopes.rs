use super::fixture;
use oas_domain::{BROWSER_READER, BROWSER_SEARCH, id};
use serde_json::json;
use uuid::Uuid;

#[tokio::test]
async fn scoped_catalog_has_immutable_owners_and_only_visible_bindings() {
    let (repo, a) = fixture().await;
    let a = Some(Uuid::parse_str(&a).unwrap());
    let other = repo
        .save(
            "projects",
            None,
            json!({"name":"B","search_pools":[[BROWSER_SEARCH]],"reader_pools":[[BROWSER_READER]]}),
        )
        .await
        .unwrap();
    let b = Some(Uuid::parse_str(other["project"]["id"].as_str().unwrap()).unwrap());
    let mut categories = Vec::new();
    let mut accounts = Vec::new();
    for owner in [None, a, b] {
        let category = repo
            .site_save(owner, "categories", None, json!({"name":"Forecast"}))
            .await
            .unwrap();
        assert_eq!(category["project_id"], json!(owner));
        assert!(
            repo.site_save(owner, "categories", None, json!({"name":"forecast"}))
                .await
                .is_err()
        );
        categories.push(category);
        accounts.push(
            repo.site_save(
                owner,
                "accounts",
                None,
                json!({"name":"Weather","username":"member"}),
            )
            .await
            .unwrap(),
        );
    }
    for (idx, owner) in [None, a, b].into_iter().enumerate() {
        for (account_idx, account) in accounts.iter().enumerate() {
            let page = json!({"name":"Report","url":"https://report.example/","category_id":categories[idx]["id"],"fields":[],"protected":true,"account_id":account["id"]});
            let result = repo.site_save(owner, "pages", None, page.clone()).await;
            assert_eq!(result.is_ok(), account_idx == 0 || idx == account_idx);
            let mut foreign = page;
            foreign["category_id"] = categories[(idx + 1) % 3]["id"].clone();
            assert!(repo.site_save(owner, "pages", None, foreign).await.is_err());
        }
    }
    let alias = categories[1]["id"].as_str().unwrap().to_ascii_uppercase();
    let account = accounts[0]["id"].as_str().unwrap().to_ascii_uppercase();
    let edited=repo.site_save(a,"pages",None,json!({"name":"Canonical","url":"https://report.example/alias","fields":[],"category_id":alias,"account_id":account,"protected":true})).await.unwrap();
    assert_eq!(edited["category_id"], categories[1]["id"]);
    assert_eq!(edited["account_id"], accounts[0]["id"]);
    repo.site_archive(a, "pages", edited["id"].as_str().unwrap(), 1)
        .await
        .unwrap();
    let own = repo.site_catalog(a).await.unwrap();
    assert_eq!(own["categories"], json!([categories[1]]));
    assert_eq!(own["accounts"], json!([accounts[1]]));
    assert_eq!(own["available_accounts"], json!([accounts[0], accounts[1]]));
    let union = repo.effective_site_catalog(a).await.unwrap();
    assert_eq!(union["categories"], json!([categories[0], categories[1]]));
    assert_eq!(union["pages"].as_array().unwrap().len(), 3);
    assert!(
        repo.site_resource(a, "categories", categories[0]["id"].as_str().unwrap())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn public_profile_shares_one_writer_and_fences_caller_and_rotation() {
    let (repo, a) = fixture().await;
    let a = Some(Uuid::parse_str(&a).unwrap());
    let other = repo
        .save(
            "projects",
            None,
            json!({"name":"B","search_pools":[[BROWSER_SEARCH]],"reader_pools":[[BROWSER_READER]]}),
        )
        .await
        .unwrap();
    let b = Some(Uuid::parse_str(other["project"]["id"].as_str().unwrap()).unwrap());
    let account = repo
        .site_save(
            None,
            "accounts",
            None,
            json!({"name":"Public","username":"member"}),
        )
        .await
        .unwrap();
    let aid = account["id"].as_str().unwrap();
    let origin = "https://forecast.example";
    let login = repo
        .site_checkout(None, origin, aid, true, &id(), 50000)
        .await
        .unwrap();
    assert_eq!(
        repo.site_checkout(a, origin, aid, true, &id(), 50000)
            .await
            .unwrap_err()
            .code,
        "SITE_SESSION_BUSY"
    );
    repo.site_release(
        None,
        &login,
        Some(json!("shared-profile")),
        Some(json!({"selector":"#member","expected":"member","url":"https://forecast.example/project/private","document_id":"private-doc"})),
        false,
    )
    .await
    .unwrap();
    let reader = repo
        .site_checkout(a, origin, aid, false, &id(), 50000)
        .await
        .unwrap();
    assert_eq!(reader["profile"], "shared-profile");
    assert_eq!(
        reader["identity"],
        json!({"selector":"#member","expected":"member"})
    );
    assert!(!repo.site_lease_valid(b, &reader).await.unwrap());
    assert_eq!(
        repo.site_checkout(b, origin, aid, false, &id(), 50000)
            .await
            .unwrap_err()
            .code,
        "SITE_SESSION_BUSY"
    );
    repo.site_release(a, &reader, None, None, false)
        .await
        .unwrap();
    let pending = repo
        .site_checkout(b, origin, aid, false, &id(), 50000)
        .await
        .unwrap();
    let grant = json!([{"account_id":aid,"credential_version":1,"account_project_id":null,"caller_project_id":b}]);
    repo.site_check_access(b, &grant, true).await.unwrap();
    assert_eq!(
        repo.site_check_access(a, &grant, true)
            .await
            .unwrap_err()
            .code,
        "SITE_ACCESS_REVOKED"
    );
    repo.site_save(None,"accounts",Some(aid),json!({"name":"Public","username":"member","expected_version":1,"secret_action":"replace","secret":{"password":"fixture"}})).await.unwrap();
    assert!(!repo.site_lease_valid(b, &pending).await.unwrap());
    assert!(repo.site_check_access(b, &grant, false).await.is_err());
    let stored: (Option<Vec<u8>>, Option<Uuid>, Option<Uuid>) =
        sqlx::query_as("SELECT profile,lease_id,project_id FROM site_sessions WHERE account_id=$1")
            .bind(Uuid::parse_str(aid).unwrap())
            .fetch_one(&repo.pool)
            .await
            .unwrap();
    assert_eq!(stored, (None, None, None));
}

#[tokio::test]
async fn global_tasks_have_no_project_and_only_the_creating_login_session_can_resume() {
    let (repo, _) = fixture().await;
    let count_projects = || {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM resources WHERE kind='projects'")
            .fetch_one(&repo.pool)
    };
    let before = count_projects().await.unwrap();
    let snapshot = repo.site_admin_snapshot(None).await.unwrap();
    assert_eq!(snapshot.site_caller().unwrap(), None);
    assert_eq!(snapshot.project.model_endpoint_id, None);
    assert!(snapshot.proxies.is_empty());
    assert!(snapshot.recording()["project"].is_null());
    let (first, _) = repo
        .login("site-storage", "site-storage-only")
        .await
        .unwrap();
    let (other, _) = repo
        .login("site-storage", "site-storage-only")
        .await
        .unwrap();
    let task = repo
        .create_bound_task(None, "login", "site-storage", json!({}), Some(&first))
        .await
        .unwrap();
    assert_eq!(task["scope"], "public");
    assert!(task["project_id"].is_null());
    let key = task["id"].as_str().unwrap();
    assert!(repo.session_site_task(None, key, &other).await.is_err());
    assert!(repo.session_site_task(None, key, &first).await.is_ok());
    repo.logout(&first).await.unwrap();
    assert!(repo.session_site_task(None, key, &first).await.is_err());
    assert_eq!(count_projects().await.unwrap(), before);
}

#[tokio::test]
async fn public_model_binding_requires_an_existing_model_and_rejects_archive_aliases() {
    let (repo, project) = fixture().await;
    assert!(
        repo.update_setting(
            "site-settings",
            json!({"expected_version":1,"model_endpoint_id":BROWSER_READER})
        )
        .await
        .is_err()
    );
    let model=repo.save("endpoints",None,json!({"name":"Model","kind":"model","provider":"openai_compatible","adapter":"chat_model","base_url":"http://fixture.test/v1","max_concurrency":1,"timeout_ms":1000,"rpm":20,"options":{"model":"fixture","tokenizer":"cl100k_base","max_input_tokens":4096,"max_output_tokens":256}})).await.unwrap();
    let alias = model["id"].as_str().unwrap().to_ascii_uppercase();
    let setting = repo
        .update_setting(
            "site-settings",
            json!({"expected_version":1,"model_endpoint_id":alias}),
        )
        .await
        .unwrap();
    assert_eq!(setting["model_endpoint_id"], model["id"]);
    assert_eq!(
        repo.site_admin_snapshot(None)
            .await
            .unwrap()
            .project
            .model_endpoint_id
            .as_deref(),
        model["id"].as_str()
    );
    assert!(
        repo.site_admin_snapshot(Some(Uuid::parse_str(&project).unwrap()))
            .await
            .unwrap()
            .project
            .model_endpoint_id
            .is_none()
    );
    assert_eq!(
        repo.archive("endpoints", &alias, 1).await.unwrap_err().code,
        "RESOURCE_IN_USE"
    );
    assert!(
        repo.update_setting(
            "site-settings",
            json!({"expected_version":1,"model_endpoint_id":null})
        )
        .await
        .is_err()
    );
    repo.update_setting(
        "site-settings",
        json!({"expected_version":2,"model_endpoint_id":null}),
    )
    .await
    .unwrap();
    repo.archive("endpoints", &alias, 1).await.unwrap();
}

#[tokio::test]
async fn creator_can_cancel_revoked_login_without_reading_evidence_or_touching_new_lease() {
    let (repo, project) = fixture().await;
    let owner = Some(Uuid::parse_str(&project).unwrap());
    let (creator, _) = repo
        .login("site-storage", "site-storage-only")
        .await
        .unwrap();
    let (other, _) = repo
        .login("site-storage", "site-storage-only")
        .await
        .unwrap();
    let account = repo
        .site_save(
            None,
            "accounts",
            None,
            json!({"name":"Cancellation","username":"fixture","enabled":true}),
        )
        .await
        .unwrap();
    let account_id = account["id"].as_str().unwrap();
    let task = repo
        .create_bound_task(
            owner,
            "login",
            "site-storage",
            json!({"account_id":account_id}),
            Some(&creator),
        )
        .await
        .unwrap();
    let key = task["id"].as_str().unwrap();
    let old_job = id();
    let old = repo
        .site_checkout(
            owner,
            "https://fixture.example",
            account_id,
            true,
            &old_job,
            10000,
        )
        .await
        .unwrap();
    let old_handle =
        json!({"job_id":old_job,"binding":old,"owner":"controller","node":{"uid":"worker"}});
    sqlx::query("INSERT INTO browser_jobs(id,owner,pod_uid,body,state) VALUES ($1,'controller','worker',$2,'opening')")
        .bind(Uuid::parse_str(&old_job).unwrap()).bind(json!({"request_id":key,"site_binding":old})).execute(&repo.pool).await.unwrap();
    let result = json!({"handle":old_handle,"account":{"name":"protected-cancellation-evidence"},"_access":[{"caller_project_id":owner,"account_id":account_id,"credential_version":1}]});
    repo.site_task_update(owner, key, "waiting_user", Some(result), None)
        .await
        .unwrap();
    repo.site_save(None,"accounts",Some(account_id),json!({"name":"Cancellation","username":"fixture","enabled":true,"expected_version":1,"secret_action":"replace","secret":{"password":"rotated-fixture"}})).await.unwrap();
    let replacement = repo
        .site_checkout(
            owner,
            "https://fixture.example",
            account_id,
            true,
            &id(),
            10000,
        )
        .await
        .unwrap();
    assert_eq!(
        repo.session_site_task(owner, key, &creator)
            .await
            .unwrap_err()
            .code,
        "SITE_ACCESS_REVOKED"
    );
    assert!(repo.site_task_cancel(owner, key, &other).await.is_err());
    assert!(repo.site_task_cancel(None, key, &creator).await.is_err());
    for _ in 0..2 {
        let (receipt, cleanup) = repo.site_task_cancel(owner, key, &creator).await.unwrap();
        assert_eq!(receipt["state"], "cancelled");
        assert!(
            receipt["result"].is_null()
                && receipt["error"].is_null()
                && receipt["input"] == json!({})
        );
        assert!(
            !receipt
                .to_string()
                .contains("protected-cancellation-evidence")
        );
        let handle = cleanup.unwrap();
        assert_eq!(handle["job_id"], old_job);
        repo.site_release(owner, &handle["binding"], None, None, false)
            .await
            .unwrap();
        assert!(repo.site_lease_valid(owner, &replacement).await.unwrap());
    }
    sqlx::query("UPDATE browser_jobs SET body=jsonb_set(body,'{site_binding,generation}','999') WHERE id=$1")
        .bind(Uuid::parse_str(&old_job).unwrap()).execute(&repo.pool).await.unwrap();
    assert!(
        repo.site_task_cancel(owner, key, &creator)
            .await
            .unwrap()
            .1
            .is_none()
    );
    sqlx::query("DELETE FROM browser_jobs WHERE id=$1")
        .bind(Uuid::parse_str(&old_job).unwrap())
        .execute(&repo.pool)
        .await
        .unwrap();
    let (receipt, cleanup) = repo.site_task_cancel(owner, key, &creator).await.unwrap();
    assert_eq!(receipt["state"], "cancelled");
    assert!(cleanup.is_none());
    assert_eq!(
        repo.session_site_task(owner, key, &creator)
            .await
            .unwrap_err()
            .code,
        "SITE_ACCESS_REVOKED"
    );
    repo.logout(&creator).await.unwrap();
    assert!(repo.site_task_cancel(owner, key, &creator).await.is_err());
}
