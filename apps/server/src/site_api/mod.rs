mod completion;
mod node_skill;
mod nodes;
mod tasks;
use crate::{
    App,
    http::{cookie, lang, parse, reply},
};
use axum::{
    Router,
    body::Bytes,
    extract::{OriginalUri, Path, Query, State},
    http::HeaderMap,
    routing::get,
};
use oas_domain::{Error, Result, Snapshot, id};
use serde_json::{Value, json};
use std::collections::HashMap;
pub use tasks::{Jobs, supervise};

#[derive(serde::Deserialize)]
struct SitePath {
    project: Option<uuid::Uuid>,
    #[serde(default, alias = "task")]
    key: String,
}

pub fn router() -> Router<App> {
    let scoped = resources();
    Router::new()
        .nest("/projects/{project}", scoped.clone())
        .merge(scoped)
        .route("/site-settings", get(settings).put(update_settings))
        .layer(tower_http::set_header::SetResponseHeaderLayer::overriding(
            axum::http::header::CACHE_CONTROL,
            axum::http::HeaderValue::from_static("no-store"),
        ))
}

async fn settings(State(app): State<App>, h: HeaderMap) -> axum::response::Response {
    reply(
        app.repo.setting("site-settings").await,
        &id(),
        lang(&h),
        200,
    )
}
async fn update_settings(
    State(app): State<App>,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    reply(
        async {
            app.repo
                .update_setting("site-settings", parse(&body)?)
                .await
        }
        .await,
        &id(),
        lang(&h),
        200,
    )
}

fn resources() -> Router<App> {
    let mut router = tasks::router()
        .merge(nodes::router())
        .route("/site-catalog", get(catalog));
    for kind in ["categories", "pages", "accounts"] {
        router = router
            .route(&format!("/site-{kind}"), get(list).post(create))
            .route(
                &format!("/site-{kind}/{{key}}"),
                get(resource).put(update).delete(remove),
            );
    }
    router
}
fn kind(uri: &axum::http::Uri) -> Result<&str> {
    uri.path()
        .split('/')
        .find_map(|v| {
            v.strip_prefix("site-")
                .filter(|k| ["categories", "pages", "accounts"].contains(k))
        })
        .ok_or_else(|| Error::invalid("kind"))
}
async fn user(app: &App, h: &HeaderMap) -> Result<String> {
    Ok(app.repo.session(&cookie(h)).await?["username"]
        .as_str()
        .unwrap_or("")
        .into())
}
async fn snapshot(app: &App, project: Option<uuid::Uuid>) -> Result<Snapshot> {
    app.repo.site_admin_snapshot(project).await
}
async fn catalog(
    State(app): State<App>,
    Path(SitePath { project, .. }): Path<SitePath>,
    h: HeaderMap,
) -> axum::response::Response {
    reply(app.repo.site_catalog(project).await, &id(), lang(&h), 200)
}
async fn list(
    State(app): State<App>,
    Path(SitePath { project, .. }): Path<SitePath>,
    OriginalUri(uri): OriginalUri,
    Query(query): Query<HashMap<String, String>>,
    h: HeaderMap,
) -> axum::response::Response {
    let result = async {
        let kind = kind(&uri)?;
        let all = app.repo.site_catalog(project).await?;
        crate::admin::page(all[kind].as_array().cloned().unwrap_or_default(), &query)
    }
    .await;
    reply(result, &id(), lang(&h), 200)
}
async fn resource(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    OriginalUri(uri): OriginalUri,
    h: HeaderMap,
) -> axum::response::Response {
    reply(
        async { app.repo.site_resource(project, kind(&uri)?, &key).await }.await,
        &id(),
        lang(&h),
        200,
    )
}
async fn create(
    State(app): State<App>,
    Path(SitePath { project, .. }): Path<SitePath>,
    OriginalUri(uri): OriginalUri,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    reply(
        async {
            app.repo
                .site_save(project, kind(&uri)?, None, parse(&body)?)
                .await
        }
        .await,
        &id(),
        lang(&h),
        201,
    )
}
async fn update(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    OriginalUri(uri): OriginalUri,
    h: HeaderMap,
    body: Bytes,
) -> axum::response::Response {
    reply(
        async {
            app.repo
                .site_save(project, kind(&uri)?, Some(&key), parse(&body)?)
                .await
        }
        .await,
        &id(),
        lang(&h),
        200,
    )
}
async fn remove(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    OriginalUri(uri): OriginalUri,
    Query(query): Query<HashMap<String, String>>,
    h: HeaderMap,
) -> axum::response::Response {
    let result = async {
        let version = query
            .get("expected_version")
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| Error::invalid("expected_version"))?;
        app.repo
            .site_archive(project, kind(&uri)?, &key, version)
            .await?;
        Ok(Value::Null)
    }
    .await;
    reply(result, &id(), lang(&h), 200)
}
