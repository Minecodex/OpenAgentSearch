use super::*;
use oas_domain::site_flow;

impl Run<'_> {
    pub(super) async fn site_automatic_login(&self, page: &Value) -> Result<()> {
        let opened = self
            .site_io(
                "open",
                &json!({"page_id":page["id"],"manual":true,"automatic_login":true}),
            )
            .await?;
        let handle = &opened["handle"];
        let mut guard = BrowserGuard::new(self, handle.clone());
        let account = &opened["account"];
        let expected = account["expected_identity"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .or(handle["identity"]["expected"].as_str())
            .or(account["username"].as_str())
            .ok_or_else(site_flow::human_required)?;
        let mut submitted = false;
        let mut opened_entry = false;
        let mut waits = 0;
        for _ in 0..16 {
            let view = self.site_command(handle, "auth_observe", json!({})).await?;
            if view["origin_approved"] != true {
                return Err(site_flow::human_required());
            }
            let controls = view["model"]["controls"]
                .as_array()
                .ok_or_else(site_flow::human_required)?;
            let challenge = view["challenge"]["kind"].as_str().unwrap_or("");
            let password_mode = controls
                .iter()
                .find(|c| c["kind"] == "choose_mode" && c["method"] == "password");
            if ["captcha", "unknown"].contains(&challenge)
                || ["qr", "sms"].contains(&challenge) && password_mode.is_none()
            {
                return Err(site_flow::human_required());
            }
            let action = if ["qr", "sms"].contains(&challenge) {
                password_mode
            } else if challenge == "agreement" {
                controls.iter().find(|c| {
                    c["kind"] == "agreement"
                        && c["ref"] == view["challenge"]["ref"]
                        && c["checked"] != true
                })
            } else {
                controls
                    .iter()
                    .find(|c| c["kind"] == "username" && c["filled"] != true)
                    .or_else(|| {
                        controls
                            .iter()
                            .find(|c| c["kind"] == "password" && c["filled"] != true)
                    })
                    .or_else(|| {
                        if !submitted {
                            controls.iter().find(|c| {
                                c["kind"] == "submit"
                                    && controls.iter().any(|n| n["kind"] == "password")
                            })
                        } else {
                            None
                        }
                    })
                    .or_else(|| {
                        if !opened_entry
                            && !controls.iter().any(|c| {
                                ["username", "password", "code"]
                                    .iter()
                                    .any(|k| c["kind"] == *k)
                            })
                        {
                            controls.iter().find(|c| c["kind"] == "open_sign_in")
                        } else {
                            None
                        }
                    })
            };
            if let Some(action) = action {
                if action["kind"] == "password" && account["has_secret"] != true {
                    return Err(site_flow::human_required());
                }
                if submitted
                    && ["username", "password", "submit"]
                        .iter()
                        .any(|k| action["kind"] == *k)
                {
                    return Err(login_failed());
                }
                let proof = view["bindings"][action["ref"].as_str().unwrap_or("")].clone();
                self.site_command(handle,"auth_act",json!({"kind":action["kind"],"ref":action["ref"],"document_id":view["document_id"],"terms_proof":proof})).await?;
                if action["kind"] == "submit" {
                    submitted = true;
                }
                if action["kind"] == "open_sign_in" {
                    opened_entry = true;
                }
                continue;
            }
            // Verify the target resource and configured identity, not merely the
            // disappearance of a login form. Authentication content is never
            // registered as a business/model replay material.
            self.site_command(
                handle,
                "act",
                json!({"action":{"action":"navigate","url":handle["url"]}}),
            )
            .await?;
            let target = self
                .site_command(handle, "observe", json!({"auth":true}))
                .await?;
            let actual = target["url"].as_str().and_then(|s| url::Url::parse(s).ok());
            let original = handle["url"].as_str().and_then(|s| url::Url::parse(s).ok());
            if target["auth_wall"] != true
                && actual
                    .as_ref()
                    .zip(original.as_ref())
                    .is_some_and(|(a, o)| {
                        a.origin() == o.origin()
                            && (a.path() == o.path()
                                || a.path()
                                    .starts_with(&format!("{}/", o.path().trim_end_matches('/'))))
                    })
                && let Ok(identity) = self
                    .site_command(handle, "identity", json!({"expected":expected}))
                    .await
            {
                let article = self.site_command(handle, "article", json!({})).await?;
                if article["body"]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty())
                {
                    self.site_command(handle, "close", json!({"save":true,"identity":identity}))
                        .await?;
                    guard.handle = None;
                    return Ok(());
                }
            }
            waits += 1;
            if waits >= 2 {
                return Err(if submitted {
                    login_failed()
                } else {
                    site_flow::human_required()
                });
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        Err(login_failed())
    }
}
fn login_failed() -> Error {
    Error::new(
        "SITE_LOGIN_FAILED",
        409,
        "绑定账号未能完成登录，已停止自动查询。",
        "The bound account could not sign in. Automatic querying stopped.",
    )
}
