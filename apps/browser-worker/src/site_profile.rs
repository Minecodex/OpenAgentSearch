use anyhow::{Context, Result, bail};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    io::{Cursor, Read, Write},
    path::{Component, Path},
};
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

const MAX_BYTES: usize = oas_domain::sites::PROFILE_LIMIT;
fn excluded(path: &Path) -> bool {
    path.components().any(|part| {
        part.as_os_str().to_str().is_some_and(|v| {
            matches!(
                v,
                "cache2"
                    | "startupCache"
                    | "http-cache"
                    | "extensions"
                    | "crashes"
                    | "minidumps"
                    | "shader-cache"
                    | "parent.lock"
                    | ".parentlock"
                    | "lock"
                    | "user.js"
                    | "prefs.js"
                    | "addonStartup.json.lz4"
            ) || v.ends_with(".log")
        })
    })
}
pub fn restore(root: &Path, encoded: &str) -> Result<()> {
    if encoded.len() > MAX_BYTES * 4 / 3 + 8 {
        bail!("SITE_PROFILE_TOO_LARGE");
    }
    let bytes = STANDARD.decode(encoded)?;
    let mut archive = ZipArchive::new(Cursor::new(bytes))?;
    if archive.len() > 20000 {
        bail!("SITE_PROFILE_TOO_LARGE");
    }
    let mut total = 0;
    for index in 0..archive.len() {
        let mut item = archive.by_index(index)?;
        let path = item.enclosed_name().context("SITE_PROFILE_INVALID")?;
        if path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
            || item.is_symlink()
            || excluded(&path)
        {
            continue;
        }
        total += usize::try_from(item.size())?;
        if total > MAX_BYTES {
            bail!("SITE_PROFILE_TOO_LARGE");
        }
        let dest = root.join(path);
        if item.is_dir() {
            std::fs::create_dir_all(dest)?;
            continue;
        }
        std::fs::create_dir_all(dest.parent().context("profile path")?)?;
        let mut contents = Vec::new();
        item.by_ref()
            .take((MAX_BYTES + 1) as u64)
            .read_to_end(&mut contents)?;
        if contents.len() > MAX_BYTES {
            bail!("SITE_PROFILE_TOO_LARGE");
        }
        std::fs::write(dest, contents)?;
    }
    Ok(())
}
pub fn snapshot(root: &Path) -> Result<String> {
    fn walk(
        root: &Path,
        path: &Path,
        zip: &mut ZipWriter<Cursor<Vec<u8>>>,
        total: &mut usize,
    ) -> Result<()> {
        for entry in std::fs::read_dir(path)? {
            let entry = entry?;
            let full = entry.path();
            let rel = full.strip_prefix(root)?;
            if excluded(rel) || entry.file_type()?.is_symlink() {
                continue;
            }
            if entry.file_type()?.is_dir() {
                walk(root, &full, zip, total)?;
                continue;
            }
            if entry.metadata()?.len() > (MAX_BYTES.saturating_sub(*total)) as u64 {
                bail!("SITE_PROFILE_TOO_LARGE");
            }
            let bytes = std::fs::read(&full)?;
            *total += bytes.len();
            if *total > MAX_BYTES {
                bail!("SITE_PROFILE_TOO_LARGE");
            }
            zip.start_file(
                rel.to_string_lossy().replace('\\', "/"),
                SimpleFileOptions::default(),
            )?;
            zip.write_all(&bytes)?;
        }
        Ok(())
    }
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    walk(root, root, &mut zip, &mut 0)?;
    let bytes = zip.finish()?.into_inner();
    if bytes.len() > MAX_BYTES {
        bail!("SITE_PROFILE_TOO_LARGE");
    }
    Ok(STANDARD.encode(bytes))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn profiles_restore_storage_but_not_runtime_configuration() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("storage/default/https_example")).unwrap();
        std::fs::write(root.path().join("cookies.sqlite"), b"cookie-state").unwrap();
        std::fs::write(
            root.path().join("storage/default/https_example/idb"),
            b"identity",
        )
        .unwrap();
        std::fs::write(root.path().join("user.js"), b"old-port").unwrap();
        let encoded = snapshot(root.path()).unwrap();
        let other = tempfile::tempdir().unwrap();
        restore(other.path(), &encoded).unwrap();
        assert_eq!(
            std::fs::read(other.path().join("cookies.sqlite")).unwrap(),
            b"cookie-state"
        );
        assert!(!other.path().join("user.js").exists());
    }
}
