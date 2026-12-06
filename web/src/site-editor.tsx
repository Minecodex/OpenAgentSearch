import { useState } from "react";
import { write } from "./api";
import { useApp } from "./state";
import { Dialog, Field, Notice, Select, Toggle } from "./ui";
import { SiteCountry, SiteFields } from "./site-fields";
import { SiteLoginOrigins, SiteOrigins } from "./site-login-origins";
import { sitePath, sitePageInput, siteAccountLabel, type SiteCatalog, type SiteField } from "./site-types";

export function SiteEditor({
  project,
  kind,
  item,
  category,
  data,
  close,
  saved,
}: {
  project: string;
  kind: "categories" | "pages" | "accounts";
  item?: any;
  category?: string;
  data: SiteCatalog;
  close: () => void;
  saved: () => void;
}) {
  const { t } = useApp();
  const [body, setBody] = useState<any>(() =>
    item
      ? { ...item }
      : {
          name: "",
          description: "",
          url: "",
          country: "",
          fields: [],
          category_id: category,
          account_id: "",
          protected: false,
          enabled: kind !== "pages",
          username: "",
          expected_identity: "",
        },
  );
  const [password, setPassword] = useState("");
  const [initial] = useState(() => JSON.stringify(body));
  const [action, setAction] = useState("keep");
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const update = (key: string, value: unknown) =>
    setBody((b: any) => ({ ...b, [key]: value }));
  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      let input: any =
        kind === "categories"
          ? { name: body.name, description: body.description }
          : kind === "pages"
            ? sitePageInput(body)
            : {
                name: body.name,
                username: body.username || "",
                expected_identity: body.expected_identity || "",
                enabled: body.enabled,
                secret_action: password ? "replace" : action,
                ...(password ? { secret: { password } } : {}),
              };
      if (item) input.expected_version = item.version;
      await write(
        sitePath(project) + "/site-" + kind + (item ? "/" + item.id : ""),
        input,
        item ? "PUT" : "POST",
      );
      setPassword("");
      saved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      layout={kind === "pages" ? "wide" : "standard"}
      title={
        kind === "categories"
          ? t("编辑分类", "Edit category")
          : kind === "pages"
            ? t("编辑网页", "Edit webpage")
            : t("网站账号", "Website account")
      }
      close={close}
      save={save}
      busy={busy}
      dirty={
        JSON.stringify(body) !== initial || !!password || action !== "keep"
      }
    >
      <div className="form-stack site-form">
        <Notice error={error} />
        <Field
          label={
            kind === "categories"
              ? t("分类名称", "Category name")
              : kind === "pages"
                ? t("网页标题", "Page title")
                : t("账号别名", "Account name")
          }
          value={body.name}
          change={(v) => update("name", v)}
          required
        />
        {kind === "categories" && (
          <Field
            label={t("适用问题", "When to use")}
            value={body.description || ""}
            change={(v) => update("description", v)}
            multiline
          />
        )}
        {kind === "pages" && (
          <>
            <Field
              label="URL"
              value={body.url}
              change={(v) => update("url", v)}
              required
            />
            <SiteCountry
              value={body.country || ""}
              change={(v) => update("country", v)}
            />
            <SiteFields
              value={body.fields || []}
              change={(fields: SiteField[]) => update("fields", fields)}
            />
            {body.protected && (
              <SiteLoginOrigins value={body.login_origins} change={v => update("login_origins", v)} />
            )}
            <SiteOrigins purpose="navigation" httpsOnly={body.protected} value={body.allowed_origins} change={value => update("allowed_origins", value)} />
            {body.protected && (
              <Select
                label={t("绑定账号", "Bound account")}
                value={body.account_id || ""}
                change={(v) => update("account_id", v)}
                options={[
                  { value: "", label: t("稍后绑定", "Bind later") },
                  ...data.available_accounts.map((a) => ({ value: a.id, label: siteAccountLabel(a, t) })),
                ]}
              />
            )}
            <Toggle label={t("需要登录", "Requires sign-in")} value={body.protected}
              change={value => update("protected", value)} disabled={busy} />
          </>
        )}
        {kind === "accounts" && (
          <>
            <Field
              label={t("用户名、邮箱或手机号", "Username, email or phone")}
              value={body.username || ""}
              change={(v) => update("username", v)}
              autoComplete="off"
            />
            <Field
              label={t("密码", "Password")}
              type="password"
              autoComplete="new-password"
              value={password}
              change={setPassword}
              hint={
                body.has_secret
                  ? t("留空保留现有密码", "Leave blank to retain the password")
                  : undefined
              }
            />
            {body.has_secret && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={action === "clear"}
                  onChange={(e) => {
                    setAction(e.target.checked ? "clear" : "keep");
                    setPassword("");
                  }}
                />
                {t("清除现有密码", "Clear saved password")}
              </label>
            )}
            <Field
              label={t("站点显示的账号标识", "Identity displayed by the site")}
              value={body.expected_identity || ""}
              change={(v) => update("expected_identity", v)}
              hint={t(
                "登录核验时与页面中的账号名称或标识比较。",
                "Compared with the account identity displayed on the website.",
              )}
            />
          </>
        )}
        {kind === "accounts" && (
          <label className="check">
            <input
              type="checkbox"
              checked={body.enabled}
              onChange={(e) => update("enabled", e.target.checked)}
            />
            {t("启用", "Enabled")}
          </label>
        )}
      </div>
    </Dialog>
  );
}
