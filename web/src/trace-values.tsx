import { Fragment, useState, type ReactNode } from "react";
import { useApp } from "./state";
import { useDiagnosticLabel } from "./call-details";
import { testOutcome } from "./request-display";
import { traceLabel, traceValue } from "./trace-labels";
import { isObject, pairs, rows, str } from "./trace-payload";
import { Btn, DataTable } from "./ui";

export function TraceDisclosure({ title, children, className = "" }: {
  title: ReactNode; children: ReactNode; className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  return <details className={"trace-disclosure " + className}
    onToggle={event => { if (event.target === event.currentTarget) setExpanded(event.currentTarget.open); }}>
    <summary>{title}</summary>
    {expanded && <div className="trace-disclosed">{children}</div>}
  </details>;
}

export function RawPayload({ title, value }: { title: string; value: unknown }) {
  return <TraceDisclosure title={title} className="trace-raw">
    <RawText value={value} />
  </TraceDisclosure>;
}
function RawText({ value }: { value: unknown }) {
  return <pre className="code-box">{JSON.stringify(value, null, 2) ?? "—"}</pre>;
}

export function TraceList<T>({ items, children, limit = 8 }: {
  items: T[]; children: (item: T, index: number) => ReactNode; limit?: number;
}) {
  const { t } = useApp();
  const [count, setCount] = useState(limit);
  return <>{items.slice(0, count).map((item, i) => <Fragment key={i}>{children(item, i)}</Fragment>)}
    {items.length > count && <Btn small onPress={() => setCount(count + limit)}>
      {t("显示更多", "Show more")} ({items.length - count})
    </Btn>}</>;
}

export function TraceFacts({ items }: { items: [string, ReactNode][] }) {
  const available = items.filter(([, v]) => v !== null && v !== undefined && v !== "");
  return available.length ? <dl className="trace-facts">{available.map(([label, value], i) =>
    <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null;
}

export function TraceFieldValues({ value, fields }: { value: unknown; fields?: unknown }) {
  const { t } = useApp();
  const definitions = rows(fields);
  return <TraceFacts items={pairs(value).map(([key, item]) => [
    str(definitions.find(f => f.key === key)?.label) || traceLabel(key, t),
    <StageData value={item} field={key} />,
  ])} />;
}

export function StageData({ value, field = "" }: { value: unknown; field?: string }) {
  const { t } = useApp();
  const diagnostic = useDiagnosticLabel();
  const scalar = (entry: unknown, key: string) => {
    if (typeof entry === "string" && ["code", "reason", "material_reason"].includes(key)) {
      const friendly = diagnostic(entry);
      return friendly !== entry ? friendly : testOutcome(traceValue(key, entry, t), t);
    }
    return traceValue(key, entry, t);
  };
  if (value == null || typeof value !== "object")
    return <span className="trace-text">{scalar(value, field)}</span>;
  if (Array.isArray(value)) {
    if (!value.length) return <span className="muted">{t("没有条目", "No entries")}</span>;
    const columns = [...new Set(rows(value).flatMap(row => Object.keys(row).filter(k => !k.startsWith("_"))))];
    const tabular = value.length <= 30 && columns.length > 0 && columns.length <= 6 &&
      value.every(row => isObject(row) && columns.every(k => row[k] == null || typeof row[k] !== "object"));
    if (tabular) return <div className="table-scroll"><DataTable>
      <DataTable.Header>{columns.map(k => <DataTable.Column key={k}>{traceLabel(k, t)}</DataTable.Column>)}</DataTable.Header>
      <DataTable.Body>{value.map((row, i) => <DataTable.Row key={i}>{columns.map(k =>
        <DataTable.Cell key={k}><span className="trace-text">{scalar(row[k], k)}</span></DataTable.Cell>
      )}</DataTable.Row>)}</DataTable.Body>
    </DataTable></div>;
    return <div className="trace-list"><TraceList items={value}>{entry =>
      <div className="trace-list-item"><StageData value={entry} field={field}/></div>
    }</TraceList></div>;
  }
  const entries = Object.entries(value).filter(([key]) => !key.startsWith("_"));
  if (!entries.length) return <span className="muted">{t("没有条目", "No entries")}</span>;
  const nested = entries.filter(([, v]) => v !== null && typeof v === "object");
  return <div className="trace-values">
    <TraceFacts items={entries.filter(([, v]) => v === null || typeof v !== "object")
      .map(([key, v]) => [traceLabel(key, t), <span className="trace-text">{scalar(v, key)}</span>])} />
    {nested.map(([key, item]) => <TraceDisclosure key={key} title={
      traceLabel(key, t) + (Array.isArray(item) ? " (" + item.length + ")" : "")
    }><StageData value={item} field={key} /></TraceDisclosure>)}
  </div>;
}
