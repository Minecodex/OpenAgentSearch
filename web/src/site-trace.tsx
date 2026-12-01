import { useApp } from "./state";
import { DataTable, Status } from "./ui";
import { countryLabel } from "./site-types";
export function SiteTrace({ items }: { items: any[] }) {
  const { t, language } = useApp();
  if (!items?.length) return null;
  const context = items.find((row) => row.caller_location)?.caller_location;
  const understanding = items.find((row) => row.understanding)?.understanding;
  const rows = items.filter((row) => row.page_id);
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
                <pre className="json">
                  {JSON.stringify(
                    row.parameters || row.decision?.queries || {},
                    null,
                    2,
                  )}
                </pre>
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
                {(row.error || row.reason || row.decision?.reason) && (
                  <p className="row-sub">
                    {row.error || row.reason || row.decision?.reason}
                  </p>
                )}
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
