import { useApp } from "./state";
import { Notice } from "./ui";
import type { SiteTask } from "./site-types";
import { TraceFieldValues } from "./trace-values";

export function SiteTrialDiagnostics({ error }: { error: SiteTask["error"] }) {
  const { t } = useApp();
  const groups = error?.details?.queries || [];
  const labels: Record<string, string> = {
    city: t("城市", "City"),
    date: t("日期", "Date"),
    country: t("国家", "Country"),
  };
  const reasons: Record<string, string> = {
    undelivered_record: t("条件证据属于其他结果记录。", "The condition evidence belongs to another result record."),
    different_record_or_column: t("条件证据与所选内容不属于同一条记录或同一列。", "The condition evidence and selected content belong to different records or columns."),
  };
  if (!groups.length) return error?.details?.reason ? <p>{String(error.details.reason)}</p> : null;
  return <section aria-label={t("试查失败详情", "Trial failure details")}>
    {groups.map((group: any, index: number) => <div key={index}>
      {groups.length > 1 && <h3>{t("查询", "Query")} {index + 1}</h3>}
      <dl className="field-map">
        <div><dt>{t("计划参数", "Planned parameters")}</dt><dd><TraceFieldValues value={group.parameters}/></dd></div>
        <div><dt>{t("结果约束", "Result constraints")}</dt><dd><TraceFieldValues value={group.constraints}/></dd></div>
      </dl>
      <ul>
        {(group.error?.details?.mismatches || []).map((failure: any, item: number) => <li key={item}>
          <b>{labels[failure.field] || failure.field}</b> · {t("预期值", "Expected")} {String(failure.expected)}
          <p>{reasons[failure.reason] || t("页面证据与查询条件不一致。", "The page evidence does not match the query condition.")}</p>
          {failure.observed && <p>{t("页面内容", "Observed content")} · {String(failure.observed).slice(0, 500)}</p>}
        </li>)}
      </ul>
      {!group.error?.details?.mismatches?.length && <Notice error={group.error?.message} />}
      {!!group.error?.details?.assessment?.missing?.length && <ul>{group.error.details.assessment.missing.map((reason:string,index:number)=><li key={index}>{reason}</li>)}</ul>}
      {group.error?.details?.reason && <p>{String(group.error.details.reason)}</p>}
    </div>)}
  </section>;
}
