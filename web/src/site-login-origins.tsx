import { useEffect, useRef, useState } from "react";
import { Field } from "./ui";
import { useApp } from "./state";

type OriginsProps = { value?: string[]; change: (value: string[]) => void };
export function SiteLoginOrigins(props: OriginsProps) { return <SiteOrigins {...props} />; }
export function SiteOrigins({ value = [], change, purpose = "login", httpsOnly = false }: OriginsProps & { purpose?: "login" | "navigation"; httpsOnly?: boolean }) {
  const { t } = useApp();
  const key = value.join("\n");
  const observed = useRef(key);
  const [text, setText] = useState(key);
  useEffect(() => {
    if (key !== observed.current) { observed.current = key; setText(key); }
  }, [key]);
  const navigationHint = httpsOnly
    ? t("每行一个精确 HTTPS 源，可含端口。受保护网页的查询跳转使用 HTTPS。", "One exact HTTPS origin per line, with optional port. Protected query destinations use HTTPS.")
    : t("每行一个精确 HTTP 或 HTTPS 源，可含端口。入口来源已允许，用于查询跳转到其他公开结果域。", "One exact HTTP or HTTPS origin per line, with optional port. The entry origin is already allowed. Add public result origins used by this query.");
  const hint = purpose === "navigation" ? navigationHint
    : t("每行一个精确 HTTPS 源（域名及可选端口）。网页入口自身已允许；只添加确实负责此账号登录的身份提供方。", "One exact HTTPS origin per line, with optional port. The entry origin is already allowed. Add only the identity provider that signs this account in.");
  return <Field label={purpose === "navigation" ? t("允许的导航来源", "Allowed navigation origins") : t("允许接收凭据的登录域", "Approved credential receiving origins")}
    value={text} multiline placeholder={purpose === "navigation" ? "https://results.example.com" : "https://login.example.com"}
    hint={hint}
    change={raw => {
      setText(raw);
      const origins = [...new Set(raw.split(/\r?\n/).map(part => part.trim()).filter(Boolean))];
      observed.current = origins.join("\n"); change(origins);
    }} />;
}
