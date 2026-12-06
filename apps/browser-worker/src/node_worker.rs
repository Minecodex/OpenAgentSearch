use super::*;

async fn dom(
    job: &Job,
    method: &str,
    target: Value,
    options: Value,
    timeout: Duration,
) -> Result<Value> {
    Ok(job
        .browser
        .call(
            "site_node_dom",
            json!({"method":method,"target":target,"options":options}),
            timeout,
        )
        .await?["value"]
        .clone())
}

async fn destination(job: &Job, raw: &str, origins: &Value) -> Result<url::Url> {
    let url = url::Url::parse(raw)?;
    if !["http", "https"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
    {
        bail!("URL_NOT_ALLOWED");
    }
    let origin = url.origin().ascii_serialization();
    let mutating = |value: &str| {
        matches!(
            value.to_ascii_lowercase().as_str(),
            "delete"
                | "remove"
                | "logout"
                | "signout"
                | "unsubscribe"
                | "checkout"
                | "payment"
                | "reset-password"
                | "change-password"
        )
    };
    let path = percent_encoding::percent_decode_str(url.path()).decode_utf8_lossy();
    if path.split('/').any(mutating)
        || url.query_pairs().any(|(key, value)| {
            ["action", "operation", "command", "cmd"].contains(&key.as_ref()) && mutating(&value)
        })
    {
        bail!("SITE_ACTION_FORBIDDEN");
    }
    if origin != job.origin
        && !origins
            .as_array()
            .is_some_and(|rows| rows.iter().any(|v| v.as_str() == Some(&origin)))
    {
        bail!("URL_NOT_ALLOWED");
    }
    egress::validate_host(
        url.host_str().context("host")?,
        url.port_or_known_default().context("port")?,
    )
    .await?;
    Ok(url)
}

pub(super) async fn operation(job: &mut Job, input: &Value, timeout: Duration) -> Result<Value> {
    let method = input["method"].as_str().context("SITE_ACTION_INVALID")?;
    let args = input["args"].as_array().context("SITE_ACTION_INVALID")?;
    let target = args.first().cloned().unwrap_or(Value::Null);
    let value = args.get(1).cloned().unwrap_or(Value::Null);
    if method == "_receipt" {
        return job
            .browser
            .call("site_node_receipt", json!({}), timeout)
            .await;
    }
    if method == "_pure" {
        return Ok(job
            .browser
            .call(
                "site_node_pure",
                json!({"method":target,"args":value}),
                timeout,
            )
            .await?["value"]
            .clone());
    }
    if [
        "_capture",
        "_capture_read",
        "_capture_freeze",
        "_capture_page",
    ]
    .contains(&method)
    {
        let current = dom(job, "url", Value::Null, json!({}), timeout).await?;
        destination(
            job,
            current.as_str().context("URL_NOT_ALLOWED")?,
            &input["origins"],
        )
        .await?;
        let mut value = value;
        if ["_capture_freeze", "_capture_page"].contains(&method) {
            value["freeze"] = json!(true);
        }
        if method == "_capture_page" {
            value["max_chars"] = json!(oas_domain::site_node::PAGE_CHARACTER_LIMIT + 1);
        }
        return dom(
            job,
            if method == "_capture" {
                "capture"
            } else if method == "_capture_page" {
                "capturePage"
            } else {
                "captureRead"
            },
            target,
            value,
            timeout,
        )
        .await;
    }
    if !["goto", "url", "wait"].contains(&method) && !(method == "inspect" && target.is_null()) {
        let valid = target
            .as_str()
            .is_some_and(|s| !s.is_empty() && s.len() <= 8192)
            || target.as_object().is_some_and(|value| {
                !value.is_empty()
                    && value.keys().all(|key| {
                        ["css", "label", "text", "role", "exact"].contains(&key.as_str())
                    })
                    && value.iter().all(|(key, value)| {
                        if key == "exact" {
                            value.is_boolean()
                        } else {
                            value.as_str().is_some_and(|s| s.len() <= 8192)
                        }
                    })
            });
        if !valid {
            bail!("SITE_ACTION_INVALID");
        }
    }
    if method == "goto" {
        let url = destination(
            job,
            target.as_str().context("URL_NOT_ALLOWED")?,
            &input["origins"],
        )
        .await?;
        let state = job
            .browser
            .call("site_node_goto", json!({"url":url.to_string()}), timeout)
            .await?;
        destination(
            job,
            state["url"].as_str().context("URL_NOT_ALLOWED")?,
            &input["origins"],
        )
        .await?;
        return dom(job, "inspect", Value::Null, json!({}), timeout).await;
    }
    let current = dom(job, "url", Value::Null, json!({}), timeout).await?;
    destination(
        job,
        current.as_str().context("URL_NOT_ALLOWED")?,
        &input["origins"],
    )
    .await?;
    if method == "url" {
        return Ok(dom(job, "inspect", Value::Null, json!({}), timeout).await?["url"].clone());
    }
    if ["inspect", "read"].contains(&method) {
        return dom(job, method, target, json!({}), timeout).await;
    }
    if method == "wait" {
        tokio::time::sleep(Duration::from_millis(
            target.as_u64().unwrap_or(0).min(10000),
        ))
        .await;
        return Ok(json!(true));
    }
    if method == "waitFor" {
        let deadline = tokio::time::Instant::now()
            + timeout.min(Duration::from_millis(
                value["timeout_ms"]
                    .as_u64()
                    .unwrap_or(timeout.as_millis() as u64),
            ));
        while tokio::time::Instant::now() < deadline {
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            if dom(job, "exists", target.clone(), value.clone(), remaining).await? == true {
                return dom(job, "inspect", target, json!({}), remaining).await;
            }
            tokio::time::sleep(Duration::from_millis(180)).await;
        }
        bail!("SITE_NODE_WAIT_CONDITION");
    }
    if !["fill", "type", "press", "click", "submit", "select"].contains(&method) {
        bail!("SITE_ACTION_INVALID");
    }
    let focus = if ["type", "press"].contains(&method) {
        "focus"
    } else {
        "locate"
    };
    let control = dom(
        job,
        focus,
        target.clone(),
        json!({"method":method}),
        timeout,
    )
    .await?;
    let before = job
        .browser
        .call("site_node_handles", json!({}), timeout)
        .await?;
    let control = dom(
        job,
        focus,
        target.clone(),
        json!({"method":method,"generation":control["generation"]}),
        timeout,
    )
    .await?;
    if method == "select" {
        let selected = dom(job, "select", target, json!({"value":value}), timeout).await?;
        return Ok(json!({"ok":true,"control":control,"actual_value":selected["value"]}));
    }
    if method == "fill"
        && !matches!(
            control["type"].as_str(),
            Some("text" | "search" | "email" | "url" | "tel" | "")
        )
        && control["tag"] != "textarea"
    {
        let text = if let Some(value) = value.as_str() {
            value.to_owned()
        } else if value.is_number() {
            value.to_string()
        } else {
            bail!("SITE_VALUE_INVALID")
        };
        let current = dom(job, "setValue", target, json!({"value":text}), timeout).await?;
        return Ok(
            json!({"ok":true,"control":control,"actual_value":current["value"],"requested_value":text,"value_matches":current["value"]==text}),
        );
    }
    if ["fill", "click"].contains(&method)
        || method == "submit" && !matches!(control["tag"].as_str(), Some("input" | "textarea"))
    {
        pointer(
            job,
            control["x"]
                .as_i64()
                .or_else(|| control["x"].as_f64().map(|v| v as i64))
                .context("x")?,
            control["y"]
                .as_i64()
                .or_else(|| control["y"].as_f64().map(|v| v as i64))
                .context("y")?,
        )
        .await?;
    }
    if ["fill", "type"].contains(&method) {
        if control["readonly"] == true
            || !matches!(control["tag"].as_str(), Some("input" | "textarea"))
        {
            bail!("SITE_ACTION_FORBIDDEN");
        }
        if method == "fill" {
            super::input(job, &["key", "--clearmodifiers", "ctrl+a"], None).await?;
        }
        let text = if let Some(value) = value.as_str() {
            value.to_owned()
        } else if value.is_number() {
            value.to_string()
        } else {
            bail!("SITE_VALUE_INVALID")
        };
        type_text(job, &text).await?;
        let current = dom(job, "inputEvents", target, json!({"value":value}), timeout).await?;
        return Ok(
            json!({"ok":true,"control":control,"actual_value":current["value"],"requested_value":value,"value_matches":current["value"]==text}),
        );
    }
    if method == "press"
        || method == "submit" && matches!(control["tag"].as_str(), Some("input" | "textarea"))
    {
        let key = if method == "submit" {
            "Enter"
        } else {
            value.as_str().context("SITE_ACTION_INVALID")?
        };
        let key = match key {
            "Enter" => "Return",
            "ArrowDown" => "Down",
            "ArrowUp" => "Up",
            "Control+A" => "ctrl+a",
            "Backspace" => "BackSpace",
            "Tab" => "Tab",
            "Escape" => "Escape",
            "Delete" => "Delete",
            "Home" => "Home",
            "End" => "End",
            _ => bail!("SITE_ACTION_INVALID"),
        };
        super::input(job, &["key", "--clearmodifiers", key], None).await?;
    }
    tokio::time::sleep(Duration::from_millis(120)).await;
    let state = job
        .browser
        .call("site_node_follow", json!({"tabs":before["tabs"]}), timeout)
        .await?;
    destination(
        job,
        state["url"].as_str().context("URL_NOT_ALLOWED")?,
        &input["origins"],
    )
    .await?;
    Ok(json!({"ok":true,"url":state["url"],"control":control}))
}
