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

/// Day and night can swap list positions. Two templates whose only differing
/// instructions address a member of the same dated record set advertise one
/// operation; the original templates remain available to the executor.
pub(super) fn operation(recipe: &Value) -> Option<Value> {
    if recipe["mode"] != "read" || !recipe["empty_target"].is_null() {
        return None;
    }
    let facts = recipe["facts"].as_array()?;
    let content = recipe["content"].as_array()?;
    let date = facts.iter().find(|f| f["field"] == "date")?;
    let parent = parent_list(date["target"]["path"].as_str()?)?;
    if !content.iter().any(|c| {
        c["tag"] == "li" && c["has_numeric_result"] == true && c["path"] == date["target"]["path"]
    }) {
        return None;
    }
    let mut other_facts = Vec::new();
    for fact in facts {
        if within_record(fact["target"]["path"].as_str()?, parent) {
            if fact["field"] != "date" {
                return None;
            }
        } else {
            other_facts.push(fact);
        }
    }
    let mut other_content = Vec::new();
    for target in content {
        if within_record(target["path"].as_str()?, parent) {
            // Only collapse leaves whose complete record is already selected.
            if !content.iter().any(|anchor| {
                anchor["tag"] == "li"
                    && anchor["has_numeric_result"] == true
                    && anchor["path"].as_str().is_some_and(|a| {
                        target["path"] == a
                            || target["path"].as_str().is_some_and(|p| {
                                p.strip_prefix(a).is_some_and(|s| s.starts_with('>'))
                            })
                    })
            }) {
                return None;
            }
        } else if !other_facts
            .iter()
            .any(|f| same_locator(target, &f["target"]))
        {
            other_content.push(target);
        }
    }
    Some(
        json!({"dated_record_list":parent,"other_facts":other_facts,"other_content":other_content}),
    )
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
            if !families.is_empty()
                && recipe["facts"].as_array().into_iter().flatten().any(|f| {
                    f["field"]
                        .as_str()
                        .is_some_and(|k| k != "date" && constraints.get(k).is_some())
                        && same_locator(target, &f["target"])
                })
            {
                // The response already carries this identity as a verified
                // fact. A breadcrumb is not a dated forecast record.
                continue;
            }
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
    fn different_positions_in_the_same_dated_list_offer_one_operation_but_keep_layout_variants() {
        let recipe = |region: &str, n: usize| {
            let target = json!({"path":format!("div#{region}>ul>li:nth-of-type({n})"),"tag":"li"});
            let mut content = target.clone();
            content["has_numeric_result"] = json!(true);
            json!({"version":1,"mode":"read","steps":[],"parameter_keys":[],"constraint_keys":["date"],
                "facts":[{"field":"date","target":target}],"content":[content]})
        };
        let a = recipe("forecast", 1);
        let b = recipe("forecast", 2);
        assert_eq!(capability_id(&a), capability_id(&b));
        assert_ne!(program_id(&a), program_id(&b));
        assert_ne!(capability_id(&a), capability_id(&recipe("nearby", 1)));
        let mut extra = b.clone();
        extra["content"]
            .as_array_mut()
            .unwrap()
            .push(json!({"tag":"p","path":"aside#other"}));
        assert_ne!(capability_id(&a), capability_id(&extra));
        let mut old = a.clone();
        let city = json!({"tag":"div","path":"main>div#place"});
        old["facts"]
            .as_array_mut()
            .unwrap()
            .push(json!({"field":"city","target":city}));
        let mut duplicate = old.clone();
        duplicate["content"].as_array_mut().unwrap().push(city);
        assert_eq!(capability_id(&old), capability_id(&duplicate));
        assert_ne!(program_id(&old), program_id(&duplicate));
    }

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
