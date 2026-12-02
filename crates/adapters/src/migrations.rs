//! Portable checksums without editing applied history or ignoring SQL changes.
use sqlx::{
    Connection, PgPool,
    migrate::{AppliedMigration, Migrate, MigrateError, Migration, Migrator},
};
use std::borrow::Cow;

fn portable(source: &Migrator, applied: &[AppliedMigration]) -> Migrator {
    let migrations = source
        .iter()
        .map(|original| {
            let sql = original.sql.replace("\r\n", "\n");
            let mut migration = Migration::new(
                original.version,
                original.description.clone(),
                original.migration_type,
                Cow::Owned(sql.clone()),
                original.no_tx,
            );
            if let Some(prior) = applied.iter().find(|m| m.version == original.version) {
                let crlf = Migration::new(
                    original.version,
                    original.description.clone(),
                    original.migration_type,
                    Cow::Owned(sql.replace('\n', "\r\n")),
                    original.no_tx,
                );
                if prior.checksum == crlf.checksum {
                    // The existing checksum is retained only when it proves the
                    // exact same script with Windows newlines. SQLx still checks
                    // all other checksums, dirty versions and missing migrations.
                    migration.checksum = prior.checksum.clone();
                }
            }
            migration
        })
        .collect::<Vec<_>>();
    let mut migrator = Migrator::DEFAULT;
    migrator.migrations = Cow::Owned(migrations);
    migrator.set_locking(false); // The caller holds the standard migration lock.
    migrator
}

pub(crate) async fn run(pool: &PgPool) -> Result<(), MigrateError> {
    // A dedicated connection closes on cancellation, so a session advisory
    // lock can never be returned to the application's connection pool.
    let mut connection = pool.acquire().await?.detach();
    connection.lock().await?;
    let result = async {
        connection.ensure_migrations_table().await?;
        let applied = connection.list_applied_migrations().await?;
        let source = sqlx::migrate!("./migrations");
        portable(&source, &applied)
            .run_direct(&mut connection)
            .await
    }
    .await;
    let unlocked = connection.unlock().await;
    let _ = connection.close().await;
    result?;
    unlocked
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::migrate::MigrationType;
    fn source(sql: &str) -> Migrator {
        let mut m = Migrator::DEFAULT;
        m.migrations = Cow::Owned(vec![Migration::new(
            1,
            Cow::Borrowed("example"),
            MigrationType::Simple,
            Cow::Owned(sql.into()),
            false,
        )]);
        m
    }
    #[test]
    fn only_exact_lf_crlf_variants_are_accepted_without_rewriting_history() {
        let lf = source("CREATE TABLE sample(id INT);\n");
        let crlf = source("CREATE TABLE sample(id INT);\r\n");
        for existing in [&lf, &crlf] {
            let prior = vec![AppliedMigration {
                version: 1,
                checksum: existing.migrations[0].checksum.clone(),
            }];
            for current in [&lf, &crlf] {
                let m = portable(current, &prior);
                assert_eq!(m.migrations[0].sql, lf.migrations[0].sql);
                assert_eq!(m.migrations[0].checksum, prior[0].checksum);
            }
        }
        let changed = source("CREATE TABLE sample(id TEXT);\n");
        let prior = vec![AppliedMigration {
            version: 1,
            checksum: lf.migrations[0].checksum.clone(),
        }];
        assert_ne!(
            portable(&changed, &prior).migrations[0].checksum,
            prior[0].checksum
        );
    }
}
