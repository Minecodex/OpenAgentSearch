//! Site-owned input contracts. No domain names or entity-specific rewrites.
use crate::{Error, Result, sites::Field};
use chrono::{Duration, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};

pub fn request_date(clock: &Value) -> Option<String> {
    let value = clock["current_time"]
        .as_str()
        .or_else(|| clock["local_time"].as_str())?;
    chrono::DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|t| t.date_naive().to_string())
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct OptionValue {
    pub value: String,
    pub label: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub parents: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Contract {
    pub description: String,
    pub semantic_type: String,
    pub source: String,
    pub complete: bool,
    pub options: Vec<OptionValue>,
    pub depends_on: Vec<String>,
    pub minimum: Option<f64>,
    pub maximum: Option<f64>,
    pub min_date: Option<String>,
    pub max_date: Option<String>,
    pub min_day_offset: Option<i64>,
    pub max_day_offset: Option<i64>,
}
impl Default for Contract {
    fn default() -> Self {
        Self {
            description: String::new(),
            semantic_type: String::new(),
            source: "free_text".into(),
            complete: false,
            options: vec![],
            depends_on: vec![],
            minimum: None,
            maximum: None,
            min_date: None,
            max_date: None,
            min_day_offset: None,
            max_day_offset: None,
        }
    }
}
fn date(value: &str) -> Option<NaiveDate> {
    (value.len() == 10)
        .then(|| NaiveDate::parse_from_str(value, "%Y-%m-%d").ok())
        .flatten()
}
fn text(value: &str, limit: usize) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= limit
        && !value.chars().any(char::is_control)
}
fn depends(fields: &[Field], start: &str, key: &str, visited: &mut HashSet<String>) -> bool {
    if !visited.insert(key.into()) {
        return false;
    }
    fields
        .iter()
        .find(|f| f.key == key)
        .and_then(|f| f.contract.as_ref())
        .is_some_and(|c| {
            c.depends_on
                .iter()
                .any(|parent| parent == start || depends(fields, start, parent, visited))
        })
}
pub fn validate(fields: &[Field]) -> Result<()> {
    for f in fields {
        let Some(c) = &f.contract else {
            continue;
        };
        let mut values = HashSet::new();
        if c.description.chars().count() > 2000
            || c.semantic_type.chars().count() > 120
            || !["free_text", "static", "dynamic", "cascade"].contains(&c.source.as_str())
            || c.options.len() > 512
            || c.depends_on.len() > 16
            || c.source == "static"
                && (!c.complete
                    || c.options.is_empty()
                    || !["text", "enum"].contains(&f.kind.as_str()))
            || c.source != "static" && c.complete
            || c.source != "static" && f.kind == "enum"
            || c.options.iter().any(|o| {
                !text(&o.value, 512)
                    || !text(&o.label, 512)
                    || !values.insert(o.value.clone())
                    || o.aliases.len() > 32
                    || o.aliases.iter().any(|s| !text(s, 512))
                    || o.parents
                        .iter()
                        .any(|(k, v)| !c.depends_on.contains(k) || !text(v, 512))
            })
            || c.depends_on
                .iter()
                .any(|key| key == &f.key || !fields.iter().any(|other| &other.key == key))
            || depends(fields, &f.key, &f.key, &mut HashSet::new())
            || [c.minimum, c.maximum]
                .into_iter()
                .flatten()
                .any(|v| !v.is_finite())
            || c.minimum.zip(c.maximum).is_some_and(|(a, b)| a > b)
            || (c.minimum.is_some() || c.maximum.is_some()) && f.kind != "number"
            || [&c.min_date, &c.max_date]
                .into_iter()
                .flatten()
                .any(|s| date(s).is_none())
            || c.min_date
                .as_ref()
                .zip(c.max_date.as_ref())
                .is_some_and(|(a, b)| a > b)
            || c.min_day_offset
                .zip(c.max_day_offset)
                .is_some_and(|(a, b)| a > b)
            || [c.min_day_offset, c.max_day_offset]
                .into_iter()
                .flatten()
                .any(|n| n.unsigned_abs() > 36600)
            || (c.min_date.is_some()
                || c.max_date.is_some()
                || c.min_day_offset.is_some()
                || c.max_day_offset.is_some())
                && f.kind != "date"
            || c.source == "static"
                && f.kind == "enum"
                && c.options.iter().map(|o| &o.value).collect::<HashSet<_>>()
                    != f.choices.iter().collect::<HashSet<_>>()
        {
            return Err(Error::invalid(&f.key));
        }
    }
    Ok(())
}
fn option_matches(option: &OptionValue, value: &str) -> bool {
    option.value == value || option.label == value || option.aliases.iter().any(|s| s == value)
}
pub fn canonical(field: &Field, value: &Value) -> Result<Value> {
    canonical_in(field, value, None)
}
fn canonical_in(
    field: &Field,
    value: &Value,
    inputs: Option<&BTreeMap<String, Value>>,
) -> Result<Value> {
    let Some(c) = &field.contract else {
        return Ok(value.clone());
    };
    let Some(s) = value.as_str() else {
        return Ok(value.clone());
    };
    let matches = c
        .options
        .iter()
        .filter(|o| {
            option_matches(o, s)
                && inputs.is_none_or(|inputs| {
                    o.parents
                        .iter()
                        .all(|(key, parent)| inputs.get(key) == Some(&json!(parent)))
                })
        })
        .collect::<Vec<_>>();
    if matches.len() > 1 {
        return Err(Error::invalid(&field.key));
    }
    if let Some(found) = matches.first() {
        return Ok(json!(found.value));
    }
    if c.source == "static" {
        return Err(Error::invalid(&field.key));
    }
    Ok(value.clone())
}

pub fn normalize(
    fields: &[Field],
    input: &serde_json::Map<String, Value>,
) -> Result<BTreeMap<String, Value>> {
    fn resolve(
        key: &str,
        fields: &[Field],
        input: &serde_json::Map<String, Value>,
        output: &mut BTreeMap<String, Value>,
        visiting: &mut HashSet<String>,
    ) -> Result<()> {
        if output.contains_key(key) {
            return Ok(());
        }
        if !visiting.insert(key.into()) {
            return Err(Error::invalid(key));
        }
        let field = fields
            .iter()
            .find(|f| f.key == key)
            .ok_or_else(|| Error::invalid(key))?;
        let Some(value) = input.get(key) else {
            return Err(Error::invalid(key));
        };
        if let Some(contract) = &field.contract {
            for parent in &contract.depends_on {
                resolve(parent, fields, input, output, visiting)?;
            }
        }
        let value = canonical_in(field, value, Some(output))?;
        output.insert(key.into(), value);
        visiting.remove(key);
        Ok(())
    }
    let mut output = BTreeMap::new();
    for key in input.keys() {
        resolve(key, fields, input, &mut output, &mut HashSet::new())?;
    }
    Ok(output)
}
pub fn validate_value(
    field: &Field,
    value: &Value,
    inputs: &BTreeMap<String, Value>,
    reference: Option<&str>,
) -> Result<()> {
    let Some(c) = &field.contract else {
        return Ok(());
    };
    let invalid = || Error::invalid(&field.key);
    if c.depends_on.iter().any(|key| !inputs.contains_key(key)) {
        return Err(invalid());
    }
    if c.options
        .iter()
        .find(|o| value == &json!(o.value))
        .is_some_and(|o| {
            o.parents
                .iter()
                .any(|(key, parent)| inputs.get(key) != Some(&json!(parent)))
        })
    {
        return Err(invalid());
    }
    if let Some(n) = value.as_f64()
        && (c.minimum.is_some_and(|min| n < min) || c.maximum.is_some_and(|max| n > max))
    {
        return Err(invalid());
    }
    if field.kind == "date" {
        let day = value.as_str().and_then(date).ok_or_else(invalid)?;
        if c.min_date
            .as_deref()
            .and_then(date)
            .is_some_and(|min| day < min)
            || c.max_date
                .as_deref()
                .and_then(date)
                .is_some_and(|max| day > max)
        {
            return Err(invalid());
        }
        if c.min_day_offset.is_some() || c.max_day_offset.is_some() {
            let base = reference.and_then(date).ok_or_else(invalid)?;
            if c.min_day_offset
                .and_then(|n| base.checked_add_signed(Duration::days(n)))
                .is_some_and(|min| day < min)
                || c.max_day_offset
                    .and_then(|n| base.checked_add_signed(Duration::days(n)))
                    .is_some_and(|max| day > max)
            {
                return Err(invalid());
            }
        }
    }
    Ok(())
}
/// A declared, observed option can prove aliases equal. Dynamic resolution is
/// checked against the real result, never by deleting administrative suffixes.
pub fn equivalent(field: &Value, requested: &Value, actual: &Value) -> bool {
    serde_json::from_value::<Field>(field.clone())
        .ok()
        .is_some_and(|f| {
            canonical(&f, requested)
                .ok()
                .zip(canonical(&f, actual).ok())
                .is_some_and(|(a, b)| a == b)
        })
}
pub fn equivalent_in_context(
    field: &Value,
    requested: &Value,
    actual: &Value,
    inputs: &Value,
) -> bool {
    let values = inputs
        .as_object()
        .into_iter()
        .flatten()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect::<BTreeMap<_, _>>();
    serde_json::from_value::<Field>(field.clone())
        .ok()
        .is_some_and(|f| {
            canonical_in(&f, requested, Some(&values))
                .ok()
                .zip(canonical_in(&f, actual, Some(&values)).ok())
                .is_some_and(|(a, b)| a == b)
        })
}

/// Semantic conditions are a different value domain from site-native codes.
/// Only a complete observed mapping can prove a contradiction. Unknown aliases
/// stay intact and must be verified against the actual result material.
pub fn known_conflict(field: &Value, requested: &Value, actual: &Value, inputs: &Value) -> bool {
    let values = inputs
        .as_object()
        .into_iter()
        .flatten()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect::<BTreeMap<_, _>>();
    serde_json::from_value::<Field>(field.clone())
        .ok()
        .is_some_and(|f| {
            f.contract.as_ref().is_some_and(|c| c.source == "static")
                && canonical_in(&f, requested, Some(&values))
                    .ok()
                    .zip(canonical_in(&f, actual, Some(&values)).ok())
                    .is_some_and(|(a, b)| a != b)
        })
}
pub fn schema(field: &Value) -> Value {
    let mut out = match field["type"].as_str() {
        Some("number") => json!({"type":"number"}),
        Some("date") => json!({"type":"string","format":"date","pattern":"^\\d{4}-\\d{2}-\\d{2}$"}),
        Some("enum") => json!({"type":"string","enum":field["choices"]}),
        _ => json!({"type":"string","minLength":1,"maxLength":2048,"pattern":"\\S"}),
    };
    if field["label"].is_string() {
        out["title"] = field["label"].clone();
    }
    if let Some(c) = field.get("contract").filter(|v| v.is_object()) {
        if c["source"] == "static" && c["complete"] == true {
            out["enum"] = json!(
                c["options"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|o| o["value"].clone())
                    .collect::<Vec<_>>()
            );
        }
        let mut description = c.clone();
        description.as_object_mut().unwrap().remove("options");
        out["description"] = json!(description.to_string());
        for (from, to) in [("minimum", "minimum"), ("maximum", "maximum")] {
            if c[from].is_number() {
                out[to] = c[from].clone();
            }
        }
    }
    out
}

#[cfg(test)]
mod tests;
