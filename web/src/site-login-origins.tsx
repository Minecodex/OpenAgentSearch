import { useEffect, useRef, useState } from "react";
import { Field } from "./ui";
import { useApp } from "./state";

export function SiteLoginOrigins({ value = [], change }: { value?: string[]; change: (value: string[]) => void }) {
  const { t } = useApp();
  const key = value.join("\n");
  const observed = useRef(key);
  const [text, setText] = useState(key);
  useEffect(() => {
    if (key !== observed.current) { observed.current = key; setText(key); }
  }, [key]);
  return <Field label={t("允许接收凭据的登录域", "Approved credential receiving origins")}
    value={text} multiline placeholder="https://login.example.com"
    hint={t("每行一个精确 HTTPS 源（域名及可选端口）。网页入口自身已允许；只添加确实负责此账号登录的身份提供方。", "One exact HTTPS origin per line, with optional port. The entry origin is already allowed. Add only the identity provider that signs this account in.")}
    change={raw => {
      setText(raw);
      const origins = [...new Set(raw.split(/\r?\n/).map(part => part.trim()).filter(Boolean))];
      observed.current = origins.join("\n"); change(origins);
    }} />;
}
