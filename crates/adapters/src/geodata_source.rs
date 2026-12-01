use crate::{geodata::from_tsv, repository::Repository};
use oas_domain::{Error, Result, sites};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    io::{Cursor, Read, Write},
    time::Duration,
};

async fn download(client: &reqwest::Client, url: &str, max: usize) -> Result<Vec<u8>> {
    use futures::StreamExt;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|_| Error::unavailable())?
        .error_for_status()
        .map_err(|_| Error::unavailable())?;
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| Error::unavailable())?;
        if bytes.len() + chunk.len() > max {
            return Err(Error::invalid("geodata_size"));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
impl Repository {
    pub async fn geo_update(&self, version: &str) -> Result<Value> {
        let current =
            sqlx::query_scalar::<_, String>("SELECT version FROM geo_releases WHERE active")
                .fetch_optional(&self.pool)
                .await
                .map_err(|_| Error::internal())?;
        if current.as_deref() == Some(version) {
            return Ok(json!({"version":version,"state":"already_active"}));
        }
        let defaults = [
            "https://download.geonames.org/export/dump/cities500.zip",
            "https://download.geonames.org/export/dump/admin1CodesASCII.txt",
            "https://raw.githubusercontent.com/unicode-org/cldr-json/48.0.0/cldr-json/cldr-localenames-full/main/en/territories.json",
            "https://raw.githubusercontent.com/unicode-org/cldr-json/48.0.0/cldr-json/cldr-localenames-full/main/zh/territories.json",
            "https://raw.githubusercontent.com/DQinYuan/chinese_province_city_area_mapper/master/cpca/resources/adcodes.csv",
        ];
        let sources = if let Ok(value) = std::env::var("OAS_GEO_SOURCES") {
            let values: Vec<String> =
                serde_json::from_str(&value).map_err(|_| Error::invalid("OAS_GEO_SOURCES"))?;
            if values.len() != 5 {
                return Err(Error::invalid("OAS_GEO_SOURCES"));
            }
            values
        } else {
            defaults.iter().map(|s| s.to_string()).collect()
        };
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(180))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| Error::internal())?;
        let mut blobs = Vec::new();
        for source in &sources {
            blobs.push(download(&client, source, 40 * 1024 * 1024).await?);
        }
        let artifact = tokio::task::spawn_blocking(move || prepare(blobs))
            .await
            .map_err(|_| Error::internal())??;
        let source = sources.join("\n");
        let file = tokio::fs::File::open(artifact.0.path())
            .await
            .map_err(|_| Error::internal())?;
        self.geo_import(version, &source, &artifact.1, file).await
    }
}
fn prepare(blobs: Vec<Vec<u8>>) -> Result<(tempfile::NamedTempFile, String)> {
    let mut file = tempfile::NamedTempFile::new().map_err(|_| Error::internal())?;
    let mut digest = Sha256::new();
    let mut write = |value: Value| -> Result<()> {
        let bytes = serde_json::to_vec(&value).map_err(|_| Error::internal())?;
        file.write_all(&bytes).map_err(|_| Error::internal())?;
        file.write_all(b"\n").map_err(|_| Error::internal())?;
        digest.update(bytes);
        digest.update(b"\n");
        Ok(())
    };
    let mut countries: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (index, language) in [(2, "en"), (3, "zh")] {
        let data: Value =
            serde_json::from_slice(&blobs[index]).map_err(|_| Error::invalid("cldr"))?;
        let names = data["main"][language]["localeDisplayNames"]["territories"]
            .as_object()
            .ok_or_else(|| Error::invalid("cldr"))?;
        for (key, name) in names {
            let country = key.split("-alt-").next().unwrap_or("");
            if country.len() == 2
                && sites::country(country)
                && let Some(name) = name.as_str()
            {
                countries
                    .entry(country.into())
                    .or_default()
                    .push(name.into());
            }
        }
    }
    for (code, mut names) in countries {
        names.push(code.clone());
        write(
            json!({"id":format!("country:{code}"),"name":names[0],"names":names,"country":code}),
        )?;
    }
    let admins = String::from_utf8_lossy(&blobs[1])
        .lines()
        .filter_map(|line| {
            let fields = line.split('\t').collect::<Vec<_>>();
            (fields.len() >= 2).then(|| (fields[0].to_owned(), fields[1].to_owned()))
        })
        .collect::<BTreeMap<_, _>>();
    for (code, name) in &admins {
        let country = code.split('.').next().unwrap_or("");
        if !sites::country(country) {
            continue;
        }
        write(
            json!({"id":format!("admin:{code}"),"name":name,"names":[name],"country":country,"province":name}),
        )?;
    }
    let mut archive =
        zip::ZipArchive::new(Cursor::new(&blobs[0])).map_err(|_| Error::invalid("geonames"))?;
    let mut cities = String::new();
    archive
        .by_name("cities500.txt")
        .map_err(|_| Error::invalid("geonames"))?
        .take(220 * 1024 * 1024 + 1)
        .read_to_string(&mut cities)
        .map_err(|_| Error::invalid("geonames"))?;
    if cities.len() > 220 * 1024 * 1024 {
        return Err(Error::invalid("geodata_size"));
    }
    for line in cities.lines() {
        let cols = line.split('\t').collect::<Vec<_>>();
        let mut value = from_tsv(line)?;
        if !value["country"]
            .as_str()
            .is_some_and(|c| !c.is_empty() && sites::country(c))
        {
            continue;
        }
        let admin = admins
            .get(&format!("{}.{}", cols[8], cols[10]))
            .cloned()
            .unwrap_or_else(|| cols[10].into());
        value["province"] = json!(admin);
        value["city"] = json!(cols[1]);
        value["district"] = Value::Null;
        write(value)?;
    }
    let csv = String::from_utf8_lossy(&blobs[4]);
    let mut records = BTreeMap::new();
    for line in csv.lines().skip(1) {
        let cols = line
            .split(',')
            .map(|s| s.trim_matches('"'))
            .collect::<Vec<_>>();
        if cols.len() >= 4 && cols[0].len() >= 6 && cols[0].is_ascii() {
            if !cols[0][..6].bytes().all(|b| b.is_ascii_digit()) {
                return Err(Error::invalid("adcode"));
            }
            if cols[1] == "市辖区" {
                continue;
            }
            records.insert(
                cols[0][..6].to_owned(),
                (
                    cols[1].to_owned(),
                    cols[2].parse::<f64>().ok(),
                    cols[3].parse::<f64>().ok(),
                ),
            );
        }
    }
    for (code, (name, longitude, latitude)) in &records {
        let province = records
            .get(&format!("{}0000", &code[..2]))
            .map(|r| r.0.clone())
            .unwrap_or_default();
        let city = records
            .get(&format!("{}00", &code[..4]))
            .map(|r| r.0.clone())
            .unwrap_or_else(|| {
                if ["11", "12", "31", "50"].contains(&&code[..2]) {
                    province.clone()
                } else {
                    String::new()
                }
            });
        let district = if code.ends_with("00") {
            String::new()
        } else {
            name.clone()
        };
        let short = name
            .trim_end_matches("省")
            .trim_end_matches("市")
            .trim_end_matches("区")
            .trim_end_matches("县");
        let names = if short.chars().count() >= 2 {
            vec![name.as_str(), short]
        } else {
            vec![name.as_str()]
        };
        write(
            json!({"id":format!("CN:{code}"),"name":name,"names":names,"country":"CN","province":province,"city":city,"district":district,"longitude":longitude,"latitude":latitude}),
        )?;
    }
    file.flush().map_err(|_| Error::internal())?;
    Ok((file, hex::encode(digest.finalize())))
}
