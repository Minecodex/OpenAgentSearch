use super::isolated_repo;
use serde_json::{Value, json};
use sha2::{Digest, Sha384};
use sqlx::migrate::Migrate;
use uuid::Uuid;

#[tokio::test]
async fn newline_only_history_is_preserved_but_changed_sql_is_rejected() {
    let repo = isolated_repo().await;
    repo.migrate().await.unwrap();
    let key = Uuid::new_v4();
    let body = json!({"name":"Preserved migration data"});
    sqlx::query("INSERT INTO resources(id,kind,body) VALUES($1,'projects',$2)")
        .bind(key)
        .bind(&body)
        .execute(&repo.pool)
        .await
        .unwrap();
    let embedded = sqlx::migrate!("./migrations");
    let migration = embedded.iter().find(|m| m.version == 12).unwrap();
    let canonical = migration.sql.replace("\r\n", "\n");
    let windows = Sha384::digest(canonical.replace('\n', "\r\n").as_bytes()).to_vec();
    sqlx::query("UPDATE _sqlx_migrations SET checksum=$1 WHERE version=12")
        .bind(&windows)
        .execute(&repo.pool)
        .await
        .unwrap();
    repo.migrate().await.unwrap();
    let checksum: Vec<u8> =
        sqlx::query_scalar("SELECT checksum FROM _sqlx_migrations WHERE version=12")
            .fetch_one(&repo.pool)
            .await
            .unwrap();
    assert_eq!(checksum, windows);
    let retained: Value = sqlx::query_scalar("SELECT body FROM resources WHERE id=$1")
        .bind(key)
        .fetch_one(&repo.pool)
        .await
        .unwrap();
    assert_eq!(retained, body);
    let changed = Sha384::digest(format!("{canonical}\nSELECT 42;\n").as_bytes()).to_vec();
    sqlx::query("UPDATE _sqlx_migrations SET checksum=$1 WHERE version=12")
        .bind(changed)
        .execute(&repo.pool)
        .await
        .unwrap();
    assert!(repo.migrate().await.is_err());
    let retained: Value = sqlx::query_scalar("SELECT body FROM resources WHERE id=$1")
        .bind(key)
        .fetch_one(&repo.pool)
        .await
        .unwrap();
    assert_eq!(retained, body);
    repo.close().await;
}

#[tokio::test]
async fn upgrade_canonicalizes_existing_references_and_rolls_back_colliding_pages() {
    let repo = isolated_repo().await;
    let migrations = sqlx::migrate!("./migrations");
    let mut conn = repo.pool.acquire().await.unwrap();
    conn.ensure_migrations_table().await.unwrap();
    for migration in migrations.iter().filter(|m| m.version < 14) {
        conn.apply(migration).await.unwrap();
    }
    let upgrade = migrations.iter().find(|m| m.version == 14).unwrap();
    let owner = Uuid::new_v4();
    sqlx::query("INSERT INTO resources(id,kind,body) VALUES ($1,'projects','{}')")
        .bind(owner)
        .execute(&mut *conn)
        .await
        .unwrap();
    let category = Uuid::parse_str("abcdef01-2345-4678-9123-000000000001").unwrap();
    let account = Uuid::parse_str("abcdef01-2345-4678-9123-000000000002").unwrap();
    for (key, kind) in [(category, "categories"), (account, "accounts")] {
        sqlx::query("INSERT INTO site_resources(id,project_id,kind,body) VALUES ($1,$2,$3,$4)")
            .bind(key)
            .bind(owner)
            .bind(kind)
            .bind(json!({"id":key,"project_id":owner,"name":kind}))
            .execute(&mut *conn)
            .await
            .unwrap();
    }
    let original = Uuid::new_v4();
    let duplicate = Uuid::new_v4();
    let upper = category.to_string().to_uppercase();
    let old = json!({"id":original,"category_id":upper,"account_id":account.to_string().to_uppercase(),"url":"https://fixture.example/report","name":"Primary"});
    let other = json!({"id":duplicate,"category_id":category,"account_id":account,"url":"https://fixture.example/report","name":"Second"});
    for (key, body) in [(original, &old), (duplicate, &other)] {
        sqlx::query(
            "INSERT INTO site_resources(id,project_id,kind,body) VALUES ($1,$2,'pages',$3)",
        )
        .bind(key)
        .bind(owner)
        .bind(body)
        .execute(&mut *conn)
        .await
        .unwrap();
    }
    let error = conn.apply(upgrade).await.unwrap_err();
    assert!(
        error.to_string().contains("canonical site page references"),
        "{error}"
    );
    let bodies: Vec<Value> =
        sqlx::query_scalar("SELECT body FROM site_resources WHERE kind='pages'")
            .fetch_all(&mut *conn)
            .await
            .unwrap();
    assert_eq!(bodies.len(), 2);
    assert!(bodies.contains(&old) && bodies.contains(&other));
    // An administrator resolves the fixture collision by distinguishing the bindings.
    sqlx::query("UPDATE site_resources SET body=body-'account_id' WHERE id=$1")
        .bind(duplicate)
        .execute(&mut *conn)
        .await
        .unwrap();
    conn.apply(upgrade).await.unwrap();
    let migrated: Value = sqlx::query_scalar("SELECT body FROM site_resources WHERE id=$1")
        .bind(original)
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    assert_eq!(migrated["category_id"], json!(category));
    assert_eq!(migrated["account_id"], json!(account));
    assert_eq!(migrated["project_id"], json!(owner));
    assert_eq!(migrated["scope"], "project");
    let retained: Value = sqlx::query_scalar("SELECT body FROM site_resources WHERE id=$1")
        .bind(duplicate)
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    assert_eq!(retained["name"], "Second");
    assert!(retained.get("account_id").is_none());
}
