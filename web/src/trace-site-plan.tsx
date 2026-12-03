import { useApp } from "./state";
import { countryLabel } from "./site-types";
import { object, pairs, planPages, rows, str, strings, type TraceObject } from "./trace-payload";
import { StageData, TraceDisclosure, TraceFacts, TraceFieldValues, TraceList } from "./trace-values";

export type Perspective = "input" | "output" | "both";
export function RegionName({ value }: { value: unknown }) {
  const { language } = useApp();
  const code = str(value);
  return <>{/^[A-Z]{2}$/.test(code) ? countryLabel(code, language) : code}</>;
}

export function QueryConditions({ group, fields }: { group: TraceObject; fields?: unknown }) {
  const { t } = useApp();
  const parameters = pairs(group.parameters);
  const outputs = strings(group.requested_outputs);
  return <div className="trace-conditions">
    {group.parameters != null && <section><h5>{t("搜索参数", "Search parameters")}</h5>
      {parameters.length ? <TraceFieldValues value={group.parameters} fields={fields}/> :
        <p className="muted">{t("无需填写表单参数", "No form parameters")}</p>}
    </section>}
    {pairs(group.constraints).length > 0 && <section><h5>{t("结果须满足", "Result conditions")}</h5>
      <TraceFieldValues value={group.constraints} fields={fields}/>
    </section>}
    {outputs.length > 0 && <section><h5>{t("要提取的内容", "Requested information")}</h5>
      <ul className="trace-tags">{outputs.map((v, i) => <li key={i}>{v}</li>)}</ul>
    </section>}
  </div>;
}

export function QueryGroups({ value, fields }: { value: unknown; fields?: unknown }) {
  const { t } = useApp();
  const groups = rows(value);
  return <TraceList items={groups}>{(group, i) => <section className="trace-query-group">
    <h4>{groups.length > 1 && <span>{t("第 ", "Group ")}{i + 1}{t(" 组 · ", " · ")}</span>}
      {group.mode === "read" ? t("直接读取网页", "Read page directly") :
        group.mode === "query" || !group.mode ? t("填写表单查询", "Search via form") : str(group.mode)}</h4>
    <QueryConditions group={group} fields={fields}/>
  </section>}</TraceList>;
}

export function SiteFields({ value }: { value: unknown }) {
  const { t } = useApp();
  const types: Record<string, string> = { text:t("文本","Text"), date:t("日期","Date"),
    number:t("数值","Number"), enum:t("选项","Choice") };
  return <div className="trace-field-list"><TraceList items={rows(value)}>{field =>
    <div><strong>{str(field.label) || str(field.key)}</strong><span>
      {Object.hasOwn(types, str(field.type)) ? types[str(field.type)] : str(field.type)}{typeof field.required === "boolean" &&
        (field.required ? t(" · 必填", " · Required") : t(" · 可选", " · Optional"))}
      {strings(field.choices).length > 0 && " · " + strings(field.choices).join(" / ")}
    </span></div>
  }</TraceList></div>;
}

function Target({ target }: { target: TraceObject }) {
  const { t } = useApp();
  const place = str(target.location);
  return <div className="trace-target">
    {str(target.question) && <p className="trace-context-question">{str(target.question)}</p>}
    <TraceFacts items={[[t("地点或市场", "Place or market"), place],
      [t("国家 / 地区", "Country / region"), str(target.country) && <RegionName value={target.country}/>]]}/>
    {pairs(target.constraints).length > 0 && <TraceFieldValues value={target.constraints}/>}
  </div>;
}

export function SitePlanning({ input, output, view }: { input: TraceObject; output: TraceObject; view: Perspective }) {
  const { t } = useApp();
  const pages = planPages(input, view === "input" ? {} : output);
  return <>
    {view !== "output" && Object.keys(object(input.target)).length > 0 &&
      <section><h4>{t("本次查询目标", "Query target")}</h4><Target target={object(input.target)}/></section>}
    <section><h4>{view === "input" ? t("候选网页", "Candidate pages") : t("逐网页查询计划", "Query plan by page")}</h4>
      {!pages.length && <p className="muted">{t("没有记录网页", "No pages recorded")}</p>}
      <TraceList items={pages}>{({ page, decision }) => {
        const fields = rows(page.fields);
        const name = str(page.name) || str(page.title) || str(page.url) || str(decision?.page_id) || t("网页", "Webpage");
        return <article className="trace-decision">
          <header><strong>{name}</strong>
            {typeof decision?.applicable === "boolean" && <span className={"trace-verdict " + (decision.applicable ? "selected" : "")}>
              {decision.applicable ? view === "output" ? t("判断适用", "Applicable") : t("已选用", "Selected") : t("不适用", "Not applicable")}
            </span>}
          </header>
          {(str(page.country) || str(page.url)) && <p className="trace-page-meta"><RegionName value={page.country}/>
            {str(page.country) && str(page.url) && " · "}{str(page.url)}</p>}
          {str(decision?.reason) && <p className="trace-decision-reason">{str(decision?.reason)}</p>}
          {decision && <QueryGroups value={decision.queries} fields={fields}/>}
          {!decision && view !== "input" && <p className="muted">{t("未记录该页的规划结果", "No decision recorded for this page")}</p>}
          {view !== "output" && fields.length > 0 && (view === "input" ? <SiteFields value={fields}/> :
            <TraceDisclosure title={t("网页可填写的字段", "Available form fields") + " (" + fields.length + ")"}>
              <SiteFields value={fields}/>
            </TraceDisclosure>)}
        </article>;
      }}</TraceList>
    </section>
  </>;
}

export function SiteUnderstanding({ input, output, view }: { input: TraceObject; output: TraceObject; view: Perspective }) {
  const { t } = useApp();
  const categories = rows(input.categories);
  const selected = strings(output.category_ids);
  return <>
    {view !== "input" && <section><h4>{t("匹配分类", "Matched categories")}</h4>
      {selected.length ? <ul className="trace-tags">{selected.map(id => <li key={id}>
        {str(categories.find(c => c.id === id)?.name) || id}</li>)}</ul> :
        <p className="muted">{Array.isArray(output.category_ids) ? t("无匹配分类", "No matching category") : t("未记录", "Not recorded")}</p>}
      {rows(output.targets).map((target, i) => <Target key={i} target={target}/>)}
    </section>}
    {view !== "output" && categories.length > 0 && <TraceDisclosure title={t("参与判断的分类", "Considered categories") + " (" + categories.length + ")"}>
      <TraceList items={categories}>{category => <div className="trace-list-item">
        <strong>{str(category.name)}</strong><p>{str(category.description)}</p></div>}</TraceList>
    </TraceDisclosure>}
  </>;
}

export function SiteAnalysis({ output }: { output: TraceObject }) {
  const { t } = useApp();
  const category = object(output.category);
  return <article className="trace-decision"><header><strong>{str(output.title) || t("网页分析结果", "Page analysis")}</strong></header>
    <TraceFacts items={[
      [t("建议分类", "Suggested category"), str(category.name)],
      [t("适用问题", "Applicable questions"), str(category.description)],
      [t("国家 / 地区", "Country / region"), str(output.country) && <RegionName value={output.country}/>],
      [t("需要登录", "Login required"), typeof output.auth_needed === "boolean" ? (output.auth_needed ? t("是", "Yes") : t("否", "No")) : null],
    ]}/>
    {!!rows(output.fields).length && <section><h5>{t("识别的查询字段", "Identified search fields")}</h5><SiteFields value={output.fields}/></section>}
    {Array.isArray(output.result_fields) && <section><h5>{t("可提取的结果", "Available result fields")}</h5>
      <StageData value={output.result_fields}/></section>}
    {!Object.keys(output).length && <p className="muted">{t("未记录", "Not recorded")}</p>}
  </article>;
}
