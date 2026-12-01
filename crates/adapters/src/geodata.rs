use crate::repository::{Repository, db};
use oas_domain::{Error, Result, sites};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::Row;
use std::collections::BTreeSet;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader};

fn tokens(raw: &str) -> Vec<String> {
    let lower = raw.to_lowercase();
    let chars: Vec<char> = lower.chars().collect();
    let mut tokens = BTreeSet::new();
    for word in lower.split(|c: char| !c.is_alphanumeric()) {
        if word.len() > 1 {
            tokens.insert(word.to_owned());
        }
    }
    let words = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>();
    for start in 0..words.len() {
        for end in start + 2..=(start + 5).min(words.len()) {
            tokens.insert(words[start..end].join(" "));
        }
    }
    for start in 0..chars.len() {
        if chars[start].is_ascii() {
            continue;
        }
        for len in 2..=32.min(chars.len() - start) {
            let text: String = chars[start..start + len].iter().collect();
            if text.chars().all(char::is_alphanumeric) {
                tokens.insert(text);
            }
        }
    }
    tokens.into_iter().take(4096).collect()
}
impl Repository {
    pub async fn geo_aliases(&self, values: &Value, country: &str) -> Result<Value> {
        let version =
            sqlx::query_scalar::<_, String>("SELECT version FROM geo_releases WHERE active")
                .fetch_optional(&self.pool)
                .await
                .map_err(db)?;
        let Some(version) = version else {
            return Ok(json!({"aliases":{}}));
        };
        let strings = values
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(key, v)| {
                v.is_string()
                    && [
                        "country",
                        "country_code",
                        "city",
                        "city_name",
                        "province",
                        "district",
                        "location",
                        "from_city",
                        "to_city",
                        "origin_city",
                        "destination_city",
                        "国家",
                        "国家代码",
                        "城市",
                        "省份",
                        "地区",
                        "区县",
                        "地点",
                        "出发城市",
                        "到达城市",
                    ]
                    .contains(&key.to_lowercase().as_str())
            })
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect::<serde_json::Map<_, _>>();
        let rows=sqlx::query("SELECT a.key,p.names FROM jsonb_each_text($2) a JOIN geo_places p ON p.version=$1 AND p.names @> ARRAY[lower(a.value)] WHERE ($3='' OR p.country=$3) ORDER BY a.key,p.id LIMIT 256")
            .bind(&version).bind(json!(strings)).bind(country).fetch_all(&self.pool).await.map_err(db)?;
        let mut aliases = serde_json::Map::new();
        for row in rows {
            let key: String = row.get("key");
            let names: Vec<String> = row.get("names");
            let entry = aliases
                .entry(key)
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .unwrap();
            for name in names {
                if entry.len() < 512 && !entry.contains(&json!(name)) {
                    entry.push(json!(name));
                }
            }
        }
        Ok(json!({"version":version,"aliases":aliases}))
    }
    pub async fn geo_resolve(&self, raw: &str) -> Result<Value> {
        if raw.chars().count() > 4096 {
            return Err(Error::invalid("address"));
        }
        let code = raw.trim().to_ascii_uppercase();
        if code.len() == 2 && sites::country(&code) {
            return Ok(
                json!({"raw":raw,"country":code,"province":null,"city":null,"district":null,"candidates":[],"state":"country_code"}),
            );
        }
        let version =
            sqlx::query_scalar::<_, String>("SELECT version FROM geo_releases WHERE active")
                .fetch_optional(&self.pool)
                .await
                .map_err(db)?;
        let Some(version) = version else {
            return Ok(
                json!({"raw":raw,"country":null,"province":null,"city":null,"district":null,"candidates":[],"state":"unavailable"}),
            );
        };
        let names = tokens(raw);
        let rows=sqlx::query("SELECT id,name,names,country,admin1,admin2,admin3,admin4,latitude,longitude FROM geo_places WHERE version=$1 AND names && $2 ORDER BY length(name) DESC,id LIMIT 128")
            .bind(&version).bind(&names).fetch_all(&self.pool).await.map_err(db)?;
        let explicit = rows
            .iter()
            .filter(|r| r.get::<String, _>("id").starts_with("country:"))
            .map(|r| r.get::<String, _>("country"))
            .collect::<BTreeSet<_>>();
        let country_names = rows
            .iter()
            .filter(|r| r.get::<String, _>("id").starts_with("country:"))
            .flat_map(|r| r.get::<Vec<String>, _>("names"))
            .filter(|n| names.contains(n))
            .collect::<BTreeSet<_>>();
        let conflicting = rows.iter().any(|r| {
            !r.get::<String, _>("id").starts_with("country:")
                && !explicit.contains(&r.get::<String, _>("country"))
                && ["name", "admin1", "admin2"]
                    .iter()
                    .any(|field| country_names.contains(&r.get::<String, _>(*field).to_lowercase()))
        });
        let rows = rows
            .iter()
            .filter(|r| {
                conflicting
                    || explicit.is_empty()
                    || explicit.contains(&r.get::<String, _>("country"))
            })
            .collect::<Vec<_>>();
        let candidates=rows.iter().map(|row|json!({"id":row.get::<String,_>("id"),"name":row.get::<String,_>("name"),"country":row.get::<String,_>("country"),
            "province":row.get::<String,_>("admin1"),"city":row.get::<String,_>("admin2"),"district":row.get::<String,_>("admin3"),
            "matched_names":row.get::<Vec<String>,_>("names").into_iter().filter(|n|names.contains(n)).collect::<Vec<_>>(),
            "latitude":row.get::<Option<f64>,_>("latitude"),"longitude":row.get::<Option<f64>,_>("longitude")})).collect::<Vec<_>>();
        let strongest = strongest(raw, &candidates);
        let countries = strongest
            .iter()
            .filter_map(|r| r["country"].as_str())
            .collect::<BTreeSet<_>>();
        let consistent = |field: &str| {
            let values = strongest
                .iter()
                .filter_map(|c| c[field].as_str())
                .filter(|s| !s.is_empty())
                .collect::<BTreeSet<_>>();
            if values.len() == 1 {
                json!(values.first())
            } else {
                Value::Null
            }
        };
        Ok(
            json!({"raw":raw,"version":version,"country":if countries.len()==1{json!(countries.first())}else{Value::Null},
            "province":consistent("province"),"city":consistent("city"),"district":consistent("district"),
            "candidates":candidates,"state":if countries.len()==1{"resolved"}else{"ambiguous"}}),
        )
    }
    /// Import bounded JSONL or GeoNames TSV. Publish only after the complete
    /// stream passes its digest check; readers keep using the prior version.
    pub async fn geo_import(
        &self,
        version: &str,
        source: &str,
        expected_digest: &str,
        reader: impl AsyncRead + Unpin,
    ) -> Result<Value> {
        if version.is_empty()
            || version.len() > 100
            || source.len() > 2048
            || expected_digest.len() != 64
        {
            return Err(Error::invalid("geodata"));
        }
        let mut tx = self.pool.begin().await.map_err(db)?;
        sqlx::query("SELECT pg_advisory_xact_lock(77183006)")
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        let present = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM geo_releases WHERE version=$1)",
        )
        .bind(version)
        .fetch_one(&mut *tx)
        .await
        .map_err(db)?;
        if present {
            return Err(sites::conflict());
        }
        sqlx::query("INSERT INTO geo_releases(version,source,digest) VALUES($1,$2,$3)")
            .bind(version)
            .bind(source)
            .bind(expected_digest)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        let mut input = BufReader::new(reader);
        let mut digest = Sha256::new();
        let mut line = String::new();
        let mut count = 0usize;
        loop {
            line.clear();
            let size = (&mut input)
                .take(2 * 1024 * 1024 + 1)
                .read_line(&mut line)
                .await
                .map_err(|_| Error::invalid("geodata"))?;
            if size == 0 {
                break;
            }
            if size > 2 * 1024 * 1024 || count > 20000000 {
                return Err(Error::invalid("geodata"));
            }
            digest.update(line.as_bytes());
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let value = if trimmed.starts_with('{') {
                serde_json::from_str::<Value>(trimmed).map_err(|_| Error::invalid("geodata"))?
            } else {
                from_tsv(trimmed)?
            };
            let name = value["name"]
                .as_str()
                .ok_or_else(|| Error::invalid("name"))?;
            let country = value["country"]
                .as_str()
                .filter(|s| !s.is_empty() && sites::country(s))
                .ok_or_else(|| Error::invalid("country"))?;
            let mut names = value["names"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_lowercase)
                .collect::<BTreeSet<_>>();
            names.insert(name.to_lowercase());
            sqlx::query("INSERT INTO geo_places(version,id,name,names,country,admin1,admin2,admin3,admin4,latitude,longitude) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(version,id) DO UPDATE SET names=EXCLUDED.names,name=EXCLUDED.name")
                .bind(version).bind(value["id"].as_str().ok_or_else(||Error::invalid("id"))?).bind(name).bind(names.into_iter().collect::<Vec<_>>())
                .bind(country).bind(value["province"].as_str().unwrap_or("")).bind(value["city"].as_str().unwrap_or(""))
                .bind(value["district"].as_str().unwrap_or("")).bind(value["admin4"].as_str().unwrap_or(""))
                .bind(value["latitude"].as_f64()).bind(value["longitude"].as_f64()).execute(&mut *tx).await.map_err(db)?;
            count += 1;
        }
        let actual = hex::encode(digest.finalize());
        if actual != expected_digest || count == 0 {
            return Err(Error::invalid("sha256"));
        }
        sqlx::query("UPDATE geo_releases SET active=false WHERE active")
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        sqlx::query("UPDATE geo_releases SET active=true WHERE version=$1")
            .bind(version)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
        tx.commit().await.map_err(db)?;
        Ok(json!({"version":version,"records":count,"sha256":actual,"source":source}))
    }
}
// Retain every matched candidate as evidence, but use only the best supported
// hierarchy to resolve fields. Equal evidence remains ambiguous.
fn strongest<'a>(raw: &str, values: &'a [Value]) -> Vec<&'a Value> {
    let raw = raw.to_lowercase();
    let canonical = |s: &str| {
        s.to_lowercase()
            .trim_end_matches(['省', '市', '区', '县'])
            .to_owned()
    };
    let score = |v: &Value| {
        let mut score = v["matched_names"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(|n| n.chars().count())
            .max()
            .unwrap_or(0);
        let mut seen = v["matched_names"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(&canonical)
            .collect::<BTreeSet<_>>();
        for field in ["province", "city", "district"] {
            if let Some(name) = v[field].as_str().filter(|s| !s.is_empty())
                && (raw.contains(&name.to_lowercase())
                    || canonical(name).chars().count() >= 2 && raw.contains(&canonical(name)))
                && seen.insert(canonical(name))
            {
                score += name.chars().count() * 2;
            }
        }
        score
    };
    let best = values.iter().map(&score).max().unwrap_or(0);
    values.iter().filter(|v| score(v) == best).collect()
}
pub(crate) fn from_tsv(line: &str) -> Result<Value> {
    let cols = line.split('\t').collect::<Vec<_>>();
    if cols.len() < 19 {
        return Err(Error::invalid("geodata"));
    }
    let mut names = cols[3].split(',').map(str::to_owned).collect::<Vec<_>>();
    names.push(cols[2].to_owned());
    Ok(
        json!({"id":cols[0],"name":cols[1],"names":names,"country":cols[8],"province":cols[10],"city":cols[11],"district":cols[12],"admin4":cols[13],
        "latitude":cols[4].parse::<f64>().ok(),"longitude":cols[5].parse::<f64>().ok()}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn address_tokens_keep_latin_words_and_chinese_hierarchy() {
        let values = tokens("中国浙江省杭州市西湖区 Hangzhou");
        assert!(values.contains(&"西湖区".into()));
        assert!(values.contains(&"hangzhou".into()));
        assert!(!values.contains(&"us".into()));
        let english = tokens("New York, United States");
        assert!(english.contains(&"new york".into()));
        assert!(english.contains(&"united states".into()));
    }
    #[test]
    fn hierarchy_disambiguates_and_equal_place_names_remain_candidates() {
        let rows = vec![
            json!({"id":"CN:330106","country":"CN","province":"浙江省","city":"杭州市","district":"西湖区","matched_names":["西湖区"]}),
            json!({"id":"CN:360103","country":"CN","province":"江西省","city":"南昌市","district":"西湖区","matched_names":["西湖区"]}),
        ];
        assert_eq!(strongest("浙江省杭州市西湖区", &rows).len(), 1);
        assert_eq!(strongest("西湖区", &rows).len(), 2);
        assert_eq!(strongest("浙江杭州西湖", &rows).len(), 1);
        let georgia = vec![
            json!({"id":"country:GE","country":"GE","matched_names":["georgia"]}),
            json!({"id":"admin:US.GA","country":"US","name":"Georgia","province":"Georgia","matched_names":["georgia"]}),
        ];
        assert_eq!(strongest("Georgia", &georgia).len(), 2);
    }
}
