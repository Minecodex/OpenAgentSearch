import { useApp } from "./state";
import { Field, Select } from "./ui";
import type { SiteField } from "./site-types";

export function SiteFieldContract({ field, change }: {field: SiteField; change: (patch: Partial<SiteField>) => void}) {
  const { t } = useApp(), contract = field.contract || {source:"free_text",complete:false,options:[],depends_on:[]};
  const update = (patch: Partial<NonNullable<SiteField["contract"]>>) => change({contract:{...contract,...patch}});
  const numeric = (key: "minimum"|"maximum"|"min_day_offset"|"max_day_offset", label: string) => <Field type="number" label={label} value={contract[key] == null ? "" : String(contract[key])} change={v=>update({[key]:v.trim() ? Number(v) : null})} />;
  return <details className="site-field-contract"><summary>{t("参数含义与限制", "Meaning and constraints")}</summary><div className="form-stack">
    <Field label={t("参数说明", "Description")} value={contract.description || ""} change={description=>update({description})} multiline />
    <Field label={t("目标类型", "Entity type")} value={contract.semantic_type || ""} change={semantic_type=>update({semantic_type})} />
    <Select label={t("选项来源", "Option source")} value={contract.source || "free_text"} change={source=>change({...(source==="static"?{type:"enum" as const}:field.type==="enum"?{type:"text" as const}:{}),contract:{...contract,source:source as typeof contract.source,complete:source==="static",options:source==="static"?field.choices.map(value=>contract.options?.find(o=>o.value===value)||{value,label:value}):contract.options}})} options={[
      {value:"free_text",label:t("自由输入", "Free text")},{value:"static",label:t("完整固定选项", "Complete fixed options")},
      {value:"dynamic",label:t("输入后搜索候选", "Search for candidates")},{value:"cascade",label:t("依赖其他参数的候选", "Dependent candidates")},
    ]} />
    <Field label={t("依赖参数，以逗号分隔", "Dependencies, separated by commas")} value={(contract.depends_on || []).join(", ")} change={v=>update({depends_on:v.split(/[,，]/).map(s=>s.trim()).filter(Boolean)})} />
    {contract.options?.length ? <div className="site-contract-options">{contract.options.map(option=><div key={option.value}><strong>{option.label}</strong><span>{option.value}</span>{!!option.aliases?.length&&<span>{option.aliases.join(" / ")}</span>}</div>)}</div> : null}
    {contract.source!=="static"&&<p className="field-help">{t("示例和热门候选不限制其他输入。执行时会读取真实候选并核对查询目标。", "Examples and popular choices do not restrict other inputs. Execution reads real candidates and verifies the target.")}</p>}
    {field.type==="number"&&<div className="site-contract-range">{numeric("minimum",t("最小值", "Minimum"))}{numeric("maximum",t("最大值", "Maximum"))}</div>}
    {field.type==="date"&&<><div className="site-contract-range">
      <Field type="date" label={t("最早固定日期", "Earliest fixed date")} value={contract.min_date || ""} change={v=>update({min_date:v||null})}/>
      <Field type="date" label={t("最晚固定日期", "Latest fixed date")} value={contract.max_date || ""} change={v=>update({max_date:v||null})}/>
      {numeric("min_day_offset",t("最早日期距请求日天数", "Earliest offset from request day"))}{numeric("max_day_offset",t("最晚日期距请求日天数", "Latest offset from request day"))}
    </div><p className="field-help">{t("固定日期与相对天数会同时约束。配置滚动日期窗口时，应按网站实际能力清空固定日期界限。", "Fixed dates and day offsets both apply. For a rolling window, clear fixed boundaries according to the site's actual capability.")}</p></>}
  </div></details>;
}
