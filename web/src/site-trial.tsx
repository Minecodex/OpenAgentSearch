import { useEffect, useState } from "react";
import { useApp } from "./state";
import { Btn, Dialog, Field, Notice, Status } from "./ui";
import { type SitePage } from "./site-types";
import { cancelSiteTask, startSiteTask, useSiteTask } from "./site-task";
import { SiteTrialResult } from "./site-trial-result";
import { SiteTrialDiagnostics } from "./site-trial-diagnostics";
import { Link } from "react-router-dom";
import { localTimestamp } from "./date-time";

export function SiteTrial({ project, page, close }: {
  project: string; page: SitePage; close: () => void; saved: () => void;
}) {
  const { t, queryClient } = useApp();
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState("");
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<unknown>();
  const task = useSiteTask(project, id);
  const loading = !!id && ["pending", "running"].includes(task.data?.state || "pending");
  useEffect(() => {
    if (id && ["complete", "error", "cancelled", "expired"].includes(task.data?.state || ""))
      void queryClient.invalidateQueries({ queryKey: ["site-catalog"] });
  }, [id, task.data?.state, queryClient]);
  async function run(relearn = false) {
    if (!query.trim() || busy || loading) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await startSiteTask(project, "trials", {
        page_id: page.id, query, relearn,
        ...(region ? { region } : {}),
        current_time: localTimestamp(),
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
  function dismiss() {
    if (loading) void cancelSiteTask(project, id).catch(() => {});
    close();
  }
  const result = task.data?.state === "complete" ? task.data.result : undefined;
  return <Dialog
    title={t("网页试查", "Webpage trial") + " · " + page.name}
    close={dismiss}
    footerActions={<>
      {loading && <Btn onPress={() => void cancel()} pending={cancelling} disabled={cancelling}>{t("取消", "Cancel")}</Btn>}
      {page.flow?.state === "ready" && <Btn onPress={() => void run(true)} disabled={!query.trim() || loading || busy || cancelling}>{t("重新学习", "Relearn workflow")}</Btn>}
      <Btn primary onPress={() => void run()} pending={busy || loading} disabled={!query.trim() || loading || busy || cancelling}>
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
        hint={t("已有流程会直接重放；首次学习会独立重放核验，成功后自动启用。总预算 5 分钟，最多尝试 3 轮。", "Saved workflows replay directly. A newly learned workflow must pass an independent replay before activation. Total budget: 5 minutes, up to 3 attempts.")} />
      <Field label={t("调用方地区", "Caller region")} value={region} change={setRegion} disabled={busy || loading}
        hint={t("可选，用于补充问题中未明确的地点，例如中国广东广州。", "Optional context for locations not specified in the question, such as Guangzhou, Guangdong, China.")} />
      {(loading || busy || task.data?.state === "cancelled") && <div className="site-trial-state" role="status">
        <Status value={loading || busy ? "running" : "cancelled"} />
        <span>{loading || busy ? task.data?.state === "pending" ? t("正在等待执行器…", "Waiting for an executor…") : t("正在执行网页试查，请稍候。", "Running the webpage query. Please wait.") : t("试查已取消，可以修改条件后重新运行。", "The trial was cancelled. Edit the conditions and run again.")}</span>
      </div>}
      {result && <SiteTrialResult value={result} page={page} id={id} submittedQuery={String(task.data?.input?.query || "")} />}
    </div>
  </Dialog>;
}
