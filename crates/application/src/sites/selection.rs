use super::*;

impl Run<'_> {
    /// Candidates are read by the host from the current page, never supplied by
    /// uploaded code or invented by the model. Resolution grants no new origin.
    pub(super) async fn node_resolve_option(
        &self,
        handle: &Value,
        page: &Value,
        parameters: &Value,
        constraints: &Value,
        args: &Value,
    ) -> Result<Value> {
        let field = args[0].as_str().ok_or_else(|| Error::invalid("field"))?;
        let definition = page["fields"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|f| f["key"] == field)
            .ok_or_else(|| Error::invalid("field"))?;
        let value = parameters.get(field).ok_or_else(|| Error::invalid(field))?;
        let mut attempted = if args[2]["attempted_searches"].is_null() {
            Vec::new()
        } else {
            args[2]["attempted_searches"]
                .as_array()
                .filter(|a| {
                    a.len() <= 3
                        && a.iter().all(|v| {
                            v.as_str()
                                .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 2048)
                        })
                })
                .cloned()
                .ok_or_else(|| Error::invalid("attempted_searches"))?
        };
        if let Some(current) = args[2]["search_text"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            && !attempted
                .iter()
                .any(|v| v.as_str().is_some_and(|s| s.trim() == current.trim()))
        {
            attempted.push(json!(current));
        }
        if attempted.len() > 3 {
            return Err(Error::invalid("attempted_searches"));
        }
        if !(args[1].is_string() || args[1].is_object()) {
            return Err(Error::invalid("candidates"));
        }
        let observation = self
            .site_command(handle, "node_op", json!({"method":"inspect","args":[]}))
            .await?;
        let rows = self
            .site_command(handle, "node_op", json!({"method":"read","args":[args[1]]}))
            .await?;
        let rows = rows
            .as_array()
            .ok_or_else(|| sites::failed("SITE_RESULT_UNVERIFIED"))?;
        if rows.len() > 64
            || rows
                .iter()
                .map(|r| r["text"].as_str().map_or(0, str::len))
                .sum::<usize>()
                > 32000
        {
            return Err(Error::invalid("candidates"));
        }
        let candidates = rows
            .iter()
            .enumerate()
            .map(|(i,r)| json!({"selector":format!("candidate_{i}"),"text":r["text"],"links":r["links"],"properties":r["properties"]}))
            .collect::<Vec<_>>();
        if serde_json::to_vec(&candidates)
            .map_err(|_| Error::internal())?
            .len()
            > 32000
        {
            return Err(Error::invalid("candidates"));
        }
        let requested = value
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| value.to_string());
        let exact = rows
            .iter()
            .filter(|r| {
                r["text"]
                    .as_str()
                    .is_some_and(|s| s.trim() == requested.trim())
                    || ["value", "data-value", "data-code"]
                        .iter()
                        .any(|key| r["properties"][key].as_str() == Some(requested.as_str()))
            })
            .collect::<Vec<_>>();
        let resolved = if exact.len() == 1 {
            json!({"status":"selected","selector":exact[0]["selector"],"reason":"Unique exact observed label or native value; original conditions still require result verification.","search_text":null})
        } else {
            let mut resolved=self.site_json("site_resolve_option",json!({"field":definition,"requested":value,"search_text":args[2]["search_text"],"attempted_searches":attempted,"parameters":parameters,"constraints":constraints,"candidates":candidates}),|v| {
            ["selected","ambiguous","not_found"].iter().any(|s|v["status"]==*s)
                && (v["search_text"].is_null() || v["search_text"].as_str().is_some_and(|s|!s.trim().is_empty()&&s.chars().count()<=200))
                && (v["status"]!="not_found" || v["search_text"].as_str().is_none_or(|next|!attempted.iter().any(|s|s.as_str().is_some_and(|old|old.trim()==next.trim()))))
                && if v["status"]=="selected" { candidates.iter().any(|row|row["selector"]==v["selector"]) } else {v["selector"].is_null()}
        }).await?;
            if resolved["status"] == "selected" {
                let index = candidates
                    .iter()
                    .position(|c| c["selector"] == resolved["selector"])
                    .ok_or_else(|| sites::failed("SITE_RESULT_UNVERIFIED"))?;
                resolved["selector"] = rows[index]["selector"].clone();
            }
            resolved
        };
        let current = self
            .site_command(handle, "node_op", json!({"method":"inspect","args":[]}))
            .await?;
        let values = |v: &Value| {
            v["controls"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|c| c["value"].is_string())
                .map(|c| json!([c["selector"], c["value"]]))
                .collect::<Vec<_>>()
        };
        if current["generation"] != observation["generation"]
            || current["url"] != observation["url"]
            || values(&current) != values(&observation)
        {
            return Err(sites::failed("SITE_DOCUMENT_CHANGED"));
        }
        let chosen = rows
            .iter()
            .find(|row| row["selector"] == resolved["selector"]);
        if let Some(chosen) = chosen {
            let identity = |row: &Value| {
                let mut properties = row["properties"].as_object().cloned().unwrap_or_default();
                properties.remove("id");
                json!([row["text"], properties, row["links"]])
            };
            let requested = value
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| value.to_string());
            if chosen["links"].as_array().is_none_or(Vec::is_empty)
                && chosen["properties"]["id"].as_str() != Some(requested.as_str())
                && rows
                    .iter()
                    .filter(|row| identity(row) == identity(chosen))
                    .count()
                    > 1
            {
                return Ok(
                    json!({"status":"ambiguous","candidate":null,"search_text":null,"reason":"Multiple candidates have indistinguishable observed identities.","generation":current["generation"]}),
                );
            }
            let fresh = self
                .site_command(
                    handle,
                    "node_op",
                    json!({"method":"read","args":[chosen["selector"]]}),
                )
                .await?;
            if fresh.as_array().is_none_or(|r| {
                r.len() != 1
                    || r[0]["text"] != chosen["text"]
                    || r[0]["links"] != chosen["links"]
                    || r[0]["properties"] != chosen["properties"]
            }) {
                return Err(sites::failed("SITE_DOCUMENT_CHANGED"));
            }
        }
        Ok(
            json!({"status":resolved["status"],"candidate":chosen,"reason":resolved["reason"],"search_text":resolved["search_text"],"generation":current["generation"]}),
        )
    }
}
