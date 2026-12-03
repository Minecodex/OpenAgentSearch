import { useState } from "react";
import { useApp } from "./state";
import { Btn, Notice } from "./ui";
import { cancelSiteTask } from "./site-task";
import type { SitePage } from "./site-types";

export function SiteFlowStatus({ page, project, changed }: { page: SitePage; project: string; changed: () => void }) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const flow = page.flow;
  const labels: Record<string, string> = {
    unverified: t("待试查", "Trial required"),
    learning: t("学习与验证中", "Learning and validating"),
    ready: t("流程可复用", "Workflow ready"),
    repairing: t("后台修复中", "Repair queued"),
    needs_login: t("需要人工验证", "Human verification required"),
    blocked: t("试查未通过", "Validation failed"),
  };
  async function cancel() {
    if (!flow?.task_id || busy) return;
    setBusy(true); setError(undefined);
    try { await cancelSiteTask(project, flow.task_id); changed(); }
    catch (e) { setError(e); }
    finally { setBusy(false); }
  }
  return <div className="row-sub site-flow-status" role="status">
    <span>{labels[flow?.state || "unverified"]}{flow?.state === "ready" ? ` · v${flow.version}` : ""}</span>
    {flow?.error?.code && <small title={flow.error.code}>{flow.state === "needs_login" ? t("完成验证或登录后重新试查。", "Complete verification or sign in, then retry the trial.") : t("请查看试查记录后重试。", "Inspect the trial record before retrying.")}</small>}
    {flow?.task_id && ["learning", "repairing"].includes(flow.state) &&
      <Btn small pending={busy} onPress={() => void cancel()}>{t("取消任务", "Cancel task")}</Btn>}
    <Notice error={error} />
  </div>;
}
