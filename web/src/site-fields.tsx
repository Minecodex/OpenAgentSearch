import { Plus } from "lucide-react";
import { useApp } from "./state";
import { Btn, Field, Select, Toggle } from "./ui";
import { countryCodes, countryLabel, type SiteField } from "./site-types";
import { SiteFieldContract } from "./site-field-contract";
export function SiteCountry({
  value,
  change,
  label,
  compact = false,
  disabled = false,
}: {
  value: string;
  change: (v: string) => void;
  label?: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const { t, language } = useApp();
  return (
    <Select
      disabled={disabled}
      hideLabel={compact}
      label={label || t("国家 / 地区", "Country / region")}
      value={value}
      change={change}
      options={[
        { value: "", label: t("默认（未指定国家）", "Default (no country)") },
        ...countryCodes
          .map((code) => ({ value: code, label: countryLabel(code, language) }))
          .sort((a, b) => a.label.localeCompare(b.label, language)),
      ]}
    />
  );
}
export function SiteFields({
  value,
  change,
}: {
  value: SiteField[];
  change: (fields: SiteField[]) => void;
}) {
  const { t } = useApp();
  const update = (index: number, patch: Partial<SiteField>) =>
    change(value.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  let next = 1;
  while (value.some((f) => f.key === "field_" + next)) next++;
  return (
    <fieldset className="site-fields">
      <legend>{t("本网页查询字段", "This webpage’s query fields")}</legend>
      {value.map((field, index) => (
        <div className="site-field-row" key={index}>
          <Field
            label={t("字段名", "Field name")}
            value={field.label}
            change={(label) => update(index, { label })}
          />
          <Field
            label={t("参数名", "Parameter key")}
            value={field.key}
            change={(key) => update(index, { key })}
          />
          <Select
            label={t("类型", "Type")}
            value={field.type}
            change={(type) =>
              update(index, { type: type as SiteField["type"] })
            }
            options={[
              { value: "text", label: t("文本", "Text") },
              { value: "number", label: t("数值", "Number") },
              { value: "date", label: t("日期", "Date") },
              { value: "enum", label: t("枚举", "Choice") },
            ]}
          />
          <div className="site-field-actions">
            <Toggle small label={t("必填", "Required")} value={field.required} change={required => update(index, { required })} />
            <Btn
              small
              aria-label={t("移除字段", "Remove field") + " " + (index + 1)}
              onPress={() => change(value.filter((_, i) => i !== index))}
            >
              {t("移除", "Remove")}
            </Btn>
          </div>
          {field.type === "enum" && (
            <div className="site-field-choices">
              <Field
                label={t("可选值，以逗号分隔", "Comma-separated choices")}
                value={field.choices.join(", ")}
                change={(v) => {
                  const choices = v
                      .split(/[,，]/)
                      .map((s) => s.trim())
                      .filter(Boolean);
                  update(index, {choices,...(field.contract?.source==="static"?{contract:{...field.contract,options:choices.map(value=>field.contract?.options?.find(o=>o.value===value)||{value,label:value})}}:{})});
                }}
              />
            </div>
          )}
          <SiteFieldContract field={field} change={patch=>update(index,patch)} />
        </div>
      ))}
      <Btn
        small
        onPress={() =>
          change([
            ...value,
            {
              key: "field_" + next,
              label: "",
              type: "text",
              required: true,
              choices: [],
            },
          ])
        }
      >
        <Plus />
        {t("添加字段", "Add field")}
      </Btn>
    </fieldset>
  );
}
