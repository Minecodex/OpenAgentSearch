import { useApp } from "./state";
import { DataTable, Status } from "./ui";
import { countryLabel } from "./site-types";
import type { Entity } from "./api";
import { QueryGroups } from "./trace-site-plan";
import { TraceFieldValues } from "./trace-values";
import { TraceIssue } from "./trace-site-stage";
import { rows as objectRows } from "./trace-payload";
export function SiteTrace({ items }: { items: any[] }) {
  const { t, language } = useApp();
  if (!items?.length) return null;
  const context = items.find((row) => row.caller_location)?.caller_location;
  const understanding = items.find((row) => row.understanding)?.understanding;
  const rows: Entity[] = items.flatMap(row => Array.isArray(row.trial_queries) ?
    objectRows(row.trial_queries).map(run => ({page_id:run.page_id, result:run, parameters:run.parameters,
      error:run.error, status:run.verified === true ? "complete" : run.verified === false ? "error" : undefined})) :
    row.page_id && (row.status || row.decision || row.error || row.result) ? [row] : []);
  return (
    <section className="site-trace-note">
      <h3>{t("分类与站点执行", "Classification and site execution")}</h3>
      {context && (
        <p>
          {t("调用方地址", "Caller address")} · {context.raw || "—"} ·{" "}
          {context.country
            ? countryLabel(context.country, language)
            : t("国家未确定", "Country unresolved")}
        </p>
      )}
      {understanding && (
        <p>
          {t("分类", "Categories")} · {(understanding.category_names || []).join(" · ") || "—"} ·{" "}
          {(understanding.targets || [])
            .map((target: any) =>
              [target.location, countryLabel(target.country || "", language)]
                .filter(Boolean)
                .join(" / "),
            )
            .join(" · ")}
        </p>
      )}
      {items.filter(row=>row.resolved_target).map((row,index)=><p key={'target-'+index}>{row.resolved_target.location||t("查询目标","Query target")} · {countryLabel(row.resolved_target.country||'',language)} · {t("国家依据","Country basis")}: {row.resolved_target.country_basis==='question'?t("问题明确指定","Explicit in question"):row.resolved_target.country_basis==='local_data'?t("地址与地名解析","Address and place data"):t("模型判断或待确定","Model inference or unresolved")} {row.resolved_target.location_resolution?.version||''}</p>)}
      {items.filter(row=>row.uncovered_target).map((row,index)=><p key={'uncovered-'+index}>{t("缺少适用来源","No applicable source")} · {row.uncovered_target.location||row.uncovered_target.question}</p>)}
      <DataTable
        aria-label={t("逐网页参数和结果", "Site parameters and results")}
      >
        <DataTable.Header>
          {[
            t("网页", "Webpage"),
            t("实际参数或规划", "Parameters or plan"),
            t("状态及原因", "State and reason"),
          ].map((h) => (
            <DataTable.Column key={h}>{h}</DataTable.Column>
          ))}
        </DataTable.Header>
        <DataTable.Body>
          {rows.map((row, index) => (
            <DataTable.Row key={index}>
              <DataTable.Cell>
                {row.title ||
                  rows.find(
                    (other) => other.page_id === row.page_id && other.title,
                  )?.title ||
                  t("站点来源", "Site source")}
              </DataTable.Cell>
              <DataTable.Cell>
                {row.decision ? <QueryGroups value={row.decision.queries}/> :
                  Object.keys(row.parameters || {}).length ? <TraceFieldValues value={row.parameters}/> :
                  <span className="muted">{row.parameters != null ? t("无需填写表单参数", "No form parameters") : "—"}</span>}
                {row.result?.flow?.cache_hit === true && <small className="row-sub">{t("已复用查询流程", "Reused saved workflow")}</small>}
              </DataTable.Cell>
              <DataTable.Cell>
                {row.status ? (
                  <Status
                    value={row.status === "complete" ? "success" : row.status}
                  />
                ) : row.decision ? (
                  t(
                    row.decision.applicable ? "适用" : "不适用",
                    row.decision.applicable ? "Applicable" : "Not applicable",
                  )
                ) : (
                  "—"
                )}
                {row.error ? <TraceIssue value={row.error}/> :
                  (row.reason || row.decision?.reason) && <p className="row-sub">{row.reason || row.decision?.reason}</p>}
                {row.result?.result?.verified && (
                  <small className="row-sub">
                    {t(
                      "已核对本次回执与条件",
                      "Submission and conditions verified",
                    )}
                  </small>
                )}
              </DataTable.Cell>
            </DataTable.Row>
          ))}
        </DataTable.Body>
      </DataTable>
      {items
        .filter((row) => row.fallback)
        .map((row, index) => (
          <p key={index}>
            {t("进入普通检索", "Ordinary search fallback")} · {row.reason}
          </p>
        ))}
    </section>
  );
}
