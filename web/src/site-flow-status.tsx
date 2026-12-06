import { useState } from "react";
import { CircleAlert } from "lucide-react";
import { useApp } from "./state";
import { Btn } from "./ui";
import type { SitePage } from "./site-types";
import { SiteScriptHelp } from "./site-node";

export function SiteFlowStatus({ page, project }: { page: SitePage; project: string; changed: () => void }) {
  const { t } = useApp();
  const [help, setHelp] = useState(false);
  const labels: Record<string, string> = {
    pending_trial: t("待试用", "Trial required"), testing: t("试用中", "Trial running"), trial_passed: t("试用成功", "Trial successful"), failed: t("试用失败", "Trial failed"),
    needs_login: t("需要登录或人工验证", "Sign-in or verification required"), stale: t("参数已变更，需更新脚本", "Inputs changed; update the script"),
  };
  return <><div className="row-sub site-flow-status" role="status"><span>{page.node ? labels[page.node.state] || t("待试用", "Trial required") : t("缺失执行脚本", "Execution script missing")}</span>
    <Btn iconOnly small aria-label={t("执行脚本操作说明", "Execution script instructions") + " · " + page.name} onPress={() => setHelp(true)}><CircleAlert size={16} /></Btn>
  </div>{help && <SiteScriptHelp project={project} page={page} close={() => setHelp(false)} />}</>;
}
