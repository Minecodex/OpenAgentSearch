use super::*;
use axum::{
    body::Body,
    http::{StatusCode, header},
    response::Response,
    routing::post,
};
use oas_domain::site_node;

pub(super) fn router() -> Router<App> {
    Router::new()
        .route("/site-pages/{key}/node", get(read).put(save).delete(remove))
        .route(
            "/site-pages/{key}/node-task",
            get(export).post(export_with_options),
        )
        .route("/site-pages/{key}/node-test", post(test))
        .layer(axum::extract::DefaultBodyLimit::max(1024 * 1024))
}
async fn read(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
) -> Response {
    reply(
        app.repo.site_node(project, &key).await,
        &id(),
        lang(&h),
        200,
    )
}
async fn save(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> Response {
    reply(
        async { app.repo.site_node_save(project, &key, parse(&body)?).await }.await,
        &id(),
        lang(&h),
        200,
    )
}
async fn remove(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    Query(query): Query<HashMap<String, String>>,
    h: HeaderMap,
) -> Response {
    reply(
        async {
            let version = query
                .get("expected_version")
                .and_then(|v| v.parse().ok())
                .ok_or_else(|| Error::invalid("expected_version"))?;
            app.repo.site_node_remove(project, &key, version).await
        }
        .await,
        &id(),
        lang(&h),
        200,
    )
}
async fn export(State(app): State<App>, Path(path): Path<SitePath>, h: HeaderMap) -> Response {
    package(app, path, h, json!({})).await
}
async fn export_with_options(
    State(app): State<App>,
    Path(path): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> Response {
    match parse(&body) {
        Ok(options) => package(app, path, h, options).await,
        Err(error) => reply(Err(error), &id(), lang(&h), 400),
    }
}
async fn package(app: App, path: SitePath, h: HeaderMap, options: Value) -> Response {
    let result=async{
        oas_domain::validation::allowed_fields(&options,&["description","requested_outputs","samples","sample_queries","scope","acceptance_cases"])?;
        let current=app.repo.site_node(path.project,&path.key).await?;
        let page=&current["page"];
        let node=&current["node"];
        let description=options.get("description").cloned().unwrap_or_else(||node.get("description").cloned().unwrap_or(page["name"].clone()));
        if description.as_str().is_none_or(|s|s.trim().is_empty()||s.chars().count()>2000||s.chars().any(|c|c.is_control()&&!matches!(c,'\n'|'\r'|'\t'))){return Err(Error::invalid("description"));}
        let outputs=options.get("requested_outputs").cloned().unwrap_or_else(||node.get("requested_outputs").cloned().unwrap_or(json!(["可见查询结果与来源链接"])));
        if outputs.as_array().is_none_or(|a|a.is_empty()||a.len()>32||a.iter().any(|v|v.as_str().is_none_or(|s|s.trim().is_empty()||s.len()>512))){return Err(Error::invalid("requested_outputs"));}
        let samples=options.get("samples").cloned().unwrap_or_else(||node.get("samples").cloned().unwrap_or(json!([])));
        if samples.as_array().is_none_or(|a|a.len()>8){return Err(Error::invalid("samples"));}
        for sample in samples.as_array().unwrap(){site_node::validate_sample(page,sample)?;}
        let queries=options.get("sample_queries").cloned().unwrap_or_else(||node.get("sample_queries").cloned().unwrap_or(json!([])));
        if queries.as_array().is_none_or(|a|a.len()>8||a.iter().any(|v|v.as_str().is_none_or(|s|s.trim().is_empty()||s.chars().count()>2048))){return Err(Error::invalid("sample_queries"));}
        let prefix=path.project.map(|p|format!("/admin/v1/projects/{p}")).unwrap_or("/admin/v1".into());
        let previous=if matches!(node["last_run"]["status"].as_str(),Some("error"|"requires_user")){&node["last_run"]}else if node["last_trial"]["error_code"].is_string(){&node["last_trial"]}else{&Value::Null};
        let task=json!({"task_version":3,"platform_url":app.origin,"resource_id":page["id"],"resource_version":page["version"],"resource_title":page["name"],
            "entry_url":page["url"],"country":page["country"],"analysis_fields":page["fields"],"input_schema":site_node::input_schema(page),
            "output_schema":serde_json::from_str::<Value>(site_node::OUTPUT_SCHEMA).map_err(|_|Error::internal())?,"sdk_version":site_node::SDK_VERSION,"allowed_origins":page["allowed_origins"],
            "authoring_goal":description,"requested_outputs":outputs,"samples":samples,"sample_queries":queries,"scope":options.get("scope").unwrap_or(&node["scope"]),"acceptance_cases":options.get("acceptance_cases").unwrap_or(&node["acceptance_cases"]),"required_coverage":oas_domain::site_acceptance::required_coverage(page),"timeout_ms":120000,
            "test_path":format!("{prefix}/site-pages/{}/node-test",path.key),"task_path":format!("{prefix}/site-tasks"),
            "previous_failure":previous,"diagnostic_path":previous["request_id"].as_str().map(|id|format!("/admin/v1/requests/{id}/export")),"business_validation":"platform_model"});
        super::node_skill::document(&task,node)
    }.await;
    match result {
        Ok(document) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/markdown; charset=utf-8")
            .header(header::CONTENT_DISPOSITION, "attachment; filename=skill.md")
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::from(document))
            .unwrap(),
        Err(error) => reply(Err(error), &id(), lang(&h), 400),
    }
}
async fn test(
    State(app): State<App>,
    Path(SitePath { project, key }): Path<SitePath>,
    h: HeaderMap,
    body: Bytes,
) -> Response {
    let input=async{
        let mut input=parse(&body)?;
        oas_domain::validation::allowed_fields(&input,&["source","parameters","query","current_time","region","expected_version"])?;
        let current=app.repo.site_node(project,&key).await?;
        if current["page"]["version"]!=input["expected_version"]||!input["expected_version"].is_i64(){return Err(oas_domain::sites::conflict());}
        let debug=input.get("parameters").is_some();
        if debug {site_node::validate_sample(&current["page"],&input["parameters"])?;if input.get("query").is_some(){return Err(Error::invalid("query"));}}
        else {oas_domain::sites::text(&input,"query",2048)?;}
        let source=input.as_object_mut().unwrap().remove("source");
        if source.is_none()&&!current["node"].is_object(){return Err(site_node::failure("SITE_NODE_REQUIRED"));}
        let mut trial=json!({"page_id":key,"expected_page_version":input["expected_version"],"query":if debug {json!("Debug saved webpage query parameters")}else{input["query"].clone()}});
        if debug {trial["parameters"]=input["parameters"].clone();}
        for field in ["current_time","region"]{if let Some(value)=input.get(field){trial[field]=value.clone();}}
        if let Some(source)=source{trial["node_source"]=source;}
        serde_json::to_vec(&trial).map_err(|_|Error::internal())
    }.await;
    match input {
        Ok(body) => tasks::start(app, project, h, Bytes::from(body), "trial").await,
        Err(error) => reply(Err(error), &id(), lang(&h), 400),
    }
}
