use super::*;
use std::{collections::BTreeSet, time::Duration};

#[tokio::test]
async fn selected_pages_survive_queue_lock_contention_after_delivery() {
    let f = Fixture::new().await;
    let mut lock = f.repo.pool.begin().await.unwrap();
    sqlx::query("SELECT pg_advisory_xact_lock(77183003)")
        .execute(&mut *lock)
        .await
        .unwrap();
    let service = f.service.clone();
    let scope = f.scope.clone();
    let request = id();
    let pending = tokio::spawn(async move {
        service
            .selected(
                &scope,
                &[
                    "https://example.org/selected-a".into(),
                    "https://example.org/selected-b".into(),
                ],
                &BTreeSet::new(),
                &request,
            )
            .await;
    });
    tokio::time::sleep(Duration::from_millis(250)).await;
    assert!(
        !pending.is_finished(),
        "selection was silently discarded while the queue was locked"
    );
    lock.commit().await.unwrap();
    tokio::time::timeout(Duration::from_secs(3), pending)
        .await
        .unwrap()
        .unwrap();
    let targets = sqlx::query_scalar::<_, String>(
        "SELECT target FROM cache_jobs WHERE scope=$1 AND kind='content' ORDER BY target",
    )
    .bind(&f.scope.project)
    .fetch_all(&f.repo.pool)
    .await
    .unwrap();
    assert_eq!(targets.len(), 2);
    assert_ne!(targets[0], targets[1]);
    f.close().await;
}
