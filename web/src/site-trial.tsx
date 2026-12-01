import { useState } from "react";
import { useApp } from "./state";
import { write } from "./api";
import { Btn, Dialog, Field, Notice, Status } from "./ui";
import { sitePath, type SitePage } from "./site-types";
import { cancelSiteTask, startSiteTask, useSiteTask } from "./site-task";
import { SiteTrialResult } from "./site-trial-result";
import { SiteTrialDiagnostics } from "./site-trial-diagnostics";
import { Link } from "react-router-dom";

export function SiteTrial({ project, page, close, saved }: {
  project: string; page: SitePage; close: () => void; saved: () => void;
}) {
  const { t } = useApp();
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState("");
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [savingMethod, setSavingMethod] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<unknown>();
  const task = useSiteTask(project, id);
  const loading = !!id && ["pending", "running"].includes(task.data?.state || "pending");
  async function run() {
    if (!query.trim() || busy || loading || savingMethod) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await startSiteTask(project, "trials", {
        page_id: page.id, query,
        ...(region ? { region } : {}),
        current_time: new Date().toISOString(),
      });
      setId(next.id);
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  }
  async function cancel() {
    if (!loading || cancelling) return;
    setCancelling(true);
    setError(undefined);
    try { await cancelSiteTask(project, id); await task.refetch(); }
    catch (e) { setError(e); }
    finally { setCancelling(false); }
  }
  async function save() {
    setSavingMethod(true);
    setError(undefined);
    try { await write(sitePath(project) + "/site-tasks/" + id + "/method", {}); saved(); }
    catch (e) { setError(e); }
    finally { setSavingMethod(false); }
  }
  function dismiss() {
    if (loading) void cancelSiteTask(project, id).catch(() => {});
    close();
  }
  const result = task.data?.state === "complete" ? task.data.result : undefined;
  const canSaveMethod = Boolean(result?.verified && !result.partial && result.queries?.length && result.queries.every((q: any) => q.verified && q.result?.empty === false));
  return <Dialog
    title={t("网页试查", "Webpage trial") + " · " + page.name}
    close={dismiss}
    footerActions={<>
      {loading && <Btn onPress={() => void cancel()} pending={cancelling} disabled={cancelling}>{t("取消", "Cancel")}</Btn>}
      <Btn primary onPress={() => void run()} pending={busy || loading} disabled={!query.trim() || loading || busy || cancelling || savingMethod}>
        {loading ? t("试查中…", "Running trial…") : t("运行真实试查", "Run live trial")}
      </Btn>
    </>}>
    <div className="form-stack site-form">
      <div className="site-trial-source">
        <span className="field-help">{t("试查网页", "Webpage to query")}</span>
        <a href={page.url} target="_blank" rel="noopener noreferrer">{page.url}</a>
      </div>
      <Notice error={error || task.error || task.data?.error?.message} />
      {task.data?.state === "error" && <SiteTrialDiagnostics error={task.data.error} />}
      {id && !result && <Link className="text-link" to={"/requests/" + id}>
        {t("查看请求记录", "View request record")}
      </Link>}
      <Field label={t("样例问题", "Sample question")} value={query} change={setQuery} multiline disabled={busy || loading}
        hint={t("用自然语言描述需求，Agent 会按本网页的字段生成参数并查询。", "Describe your request. The agent will generate parameters for this webpage and run the query.")} />
      <Field label={t("调用方地区", "Caller region")} value={region} change={setRegion} disabled={busy || loading}
        hint={t("可选，用于补充问题中未明确的地点，例如中国广东广州。", "Optional context for locations not specified in the question, such as Guangzhou, Guangdong, China.")} />
      {(loading || busy || task.data?.state === "cancelled") && <div className="site-trial-state" role="status">
        <Status value={loading || busy ? "running" : "cancelled"} />
        <span>{loading || busy ? task.data?.state === "pending" ? t("正在等待执行器…", "Waiting for an executor…") : t("正在执行网页试查，请稍候。", "Running the webpage query. Please wait.") : t("试查已取消，可以修改条件后重新运行。", "The trial was cancelled. Edit the conditions and run again.")}</span>
      </div>}
      {result && <SiteTrialResult value={result} page={page} id={id} submittedQuery={String(task.data?.input?.query || "")} />}
      {canSaveMethod && <Btn onPress={() => void save()} pending={savingMethod} disabled={busy || savingMethod}>{t("保存已验证方法", "Save verified method")}</Btn>}
    </div>
  </Dialog>;
}
