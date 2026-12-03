use super::*;
use std::collections::HashSet;

struct Family<'a> {
    parent: &'a str,
    scope: &'a str,
    anchors: HashSet<&'a str>,
    records: Vec<&'a Value>,
}

/// A date may move between sibling records when a site changes from
/// daytime/night to night/next day. Keep the learned container and the live
/// publisher's date scope. Never search the whole page for a matching day.
fn parent_list(path: &str) -> Option<&str> {
    let (parent, item) = path.rsplit_once('>')?;
    let index = item.strip_prefix("li:nth-of-type(")?.strip_suffix(')')?;
    index.parse::<usize>().ok()?;
    Some(parent)
}

fn within_record(path: &str, parent: &str) -> bool {
    path.strip_prefix(parent)
        .and_then(|suffix| suffix.strip_prefix('>'))
        .and_then(|suffix| suffix.split('>').next())
        .is_some_and(|item| item.starts_with("li:nth-of-type("))
}

pub(super) struct Extraction<'a> {
    pub nodes: Vec<&'a Value>,
    pub missing_number: bool,
    families: Vec<Family<'a>>,
}

impl<'a> Extraction<'a> {
    pub fn new(recipe: &Value, view: &'a Value, constraints: &Value) -> Result<Self> {
        let targets = recipe["content"].as_array().ok_or_else(failed)?;
        let mut families = Vec::new();
        if recipe["mode"] == "read"
            && let Some(date) = constraints["date"].as_str()
        {
            for anchor in targets
                .iter()
                .filter(|t| t["tag"] == "li" && t["has_numeric_result"] == true)
            {
                let node = resolve(view, anchor, true)?;
                let Some(path) = node["locator"]["path"].as_str() else {
                    continue;
                };
                let Some(parent) = parent_list(path) else {
                    continue;
                };
                let Some(scope) = node["date_context"]["scope_ref"].as_str() else {
                    continue;
                };
                if let Some(family) = families
                    .iter_mut()
                    .find(|f: &&mut Family| f.parent == parent && f.scope == scope)
                {
                    family.anchors.insert(path);
                    continue;
                }
                let row_filter = recipe["facts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|proof| {
                        proof["field"]
                            .as_str()
                            .is_some_and(|f| f != "date" && constraints.get(f).is_some())
                            && proof["target"]["path"]
                                .as_str()
                                .is_some_and(|p| within_record(p, parent))
                    });
                if row_filter {
                    continue;
                }
                let mut records: Vec<_> = view["results"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|r| {
                        r["locator"]["tag"] == "li"
                            && r["date_context"]["scope_ref"] == scope
                            && r["date_context"]["date"] == date
                            && result_has_number(r)
                            && r["locator"]["path"].as_str().and_then(parent_list) == Some(parent)
                    })
                    .collect();
                if !records.is_empty() {
                    records.sort_by_key(|r| {
                        r["locator"]["path"]
                            .as_str()
                            .and_then(|p| p.rsplit_once('('))
                            .and_then(|(_, n)| n.trim_end_matches(')').parse::<usize>().ok())
                    });
                    families.push(Family {
                        parent,
                        scope,
                        anchors: HashSet::from([path]),
                        records,
                    });
                }
            }
        }
        let mut nodes = Vec::new();
        let mut seen = HashSet::new();
        let mut missing_number = false;
        for target in targets {
            let family = target["path"].as_str().and_then(|p| {
                families.iter().find(|f| {
                    f.anchors.iter().any(|prefix| {
                        p == *prefix || p.strip_prefix(*prefix).is_some_and(|s| s.starts_with('>'))
                    })
                })
            });
            if let Some(family) = family {
                for &node in &family.records {
                    if seen.insert(node["ref"].as_str().ok_or_else(failed)?) {
                        nodes.push(node);
                    }
                }
            } else {
                let node = resolve(view, target, true)?;
                if target["has_numeric_result"] == true
                    && node["empty_candidate"] != true
                    && !result_has_number(node)
                {
                    missing_number = true;
                }
                if seen.insert(node["ref"].as_str().ok_or_else(failed)?) {
                    nodes.push(node);
                }
            }
        }
        Ok(Self {
            nodes,
            families,
            missing_number,
        })
    }

    pub fn fact(&self, key: &str, target: &Value, view: &'a Value) -> Result<&'a Value> {
        let node = resolve(view, target, true)?;
        if key == "date"
            && let Some(family) = self.families.iter().find(|f| {
                node["date_context"]["scope_ref"] == f.scope
                    && target["path"]
                        .as_str()
                        .is_some_and(|p| within_record(p, f.parent))
            })
        {
            return Ok(family.records[0]);
        }
        Ok(node)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn learned_read_rebinds_all_current_periods_and_date_proof_in_the_original_section() {
        let row = |parent: &str, n: u8, date: &str, scope: &str| {
            json!({
                "ref":format!("{parent}-{n}"),"locator":{"tag":"li","path":format!("div#{parent}>ul>li:nth-of-type({n})")},
                "text":"Forecast 20°C", "date_context":{"date":date,"scope_ref":scope}
            })
        };
        let view = json!({"results":[row("forecast",1,"2026-12-02","main"),row("forecast",2,"2026-12-03","main"),
            row("forecast",3,"2026-12-03","main"),row("nearby",1,"2026-12-03","aside")]});
        let page = json!({"query_mode":"read","url":"https://example.org/report","fields":[]});
        let recipe = Learner::default()
            .finish(
                &json!({"action":{"action":"finish"},"facts":[],"content_refs":["forecast-1"]}),
                &view,
                &page,
                &json!({}),
                &json!({}),
            )
            .unwrap();
        let conditions = json!({"date":"2026-12-03"});
        assert!(applicable(&recipe, &page, &json!({}), &conditions));
        let next = decision(&recipe, &mut 0, &view, &json!({}), &conditions).unwrap();
        assert_eq!(next["facts"][0]["ref"], "forecast-2");
        assert_eq!(next["content_refs"], json!(["forecast-2", "forecast-3"]));
        let mut different = page.clone();
        different["account_id"] = json!("other");
        assert!(!applicable(&recipe, &different, &json!({}), &conditions));
    }
}
