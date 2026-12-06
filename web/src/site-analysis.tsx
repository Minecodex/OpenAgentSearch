import { useEffect, useState } from "react";
import { useApp } from "./state";
import { RawPayload, TraceDisclosure, TraceFacts } from "./trace-values";
import { nodeName, object, rows, str } from "./trace-payload";
import { write } from "./api";
import { Btn, Dialog, Field, Notice, Select, Status, Toggle } from "./ui";
import { SiteCountry, SiteFields } from "./site-fields";
import { sitePath, siteAccountLabel, type SiteCatalog } from "./site-types";
import { cancelSiteTask, startSiteTask, useSiteTask } from "./site-task";
import { SiteLogin } from "./site-login";
import { SiteLoginOrigins, SiteOrigins } from "./site-login-origins";

export function SiteAnalysis({
  project,
  data,
  close,
  saved,
  refreshCatalog,
}: {
  project: string;
  data: SiteCatalog;
  close: () => void;
  saved: (category: string) => void;
  refreshCatalog: () => Promise<unknown>;
}) {
  const { t } = useApp();
  const [url, setUrl] = useState("");
  const [account, setAccount] = useState("");
  const [id, setId] = useState("");
  const [login, setLogin] = useState("");
  const task = useSiteTask(project, id);
  const [stage, setStage] = useState<"input" | "review" | "confirm">("input");
  const [draft, setDraft] = useState<any>();
  const [category, setCategory] = useState({ name: "", description: "" });
  const [destination, setDestination] = useState("new");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (task.data?.state === "complete" && !draft) {
      const result = task.data.result;
      setDraft(result.page);
      setCategory(result.category);
      const match = data.categories.find(
        (c) => c.name.toLowerCase() === result.category.name?.toLowerCase(),
      );
      setDestination(match?.id || "new");
      setStage("review");
    }
  }, [task.data, draft, data.categories]);
  const loading =
    !!id && ["pending", "running"].includes(task.data?.state || "pending");
  function change(key: string, value: any) {
    setDraft((d: any) => ({
      ...d,
      [key]: value,
      ...(key === "protected" && !value ? { account_id: null } : {}),
    }));
  }
  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      if (stage === "input") {
        const started = await startSiteTask(project, "analysis", {
          url,
          ...(account ? { account_id: account } : {}),
        });
        setId(started.id);
      } else if (stage === "review") {
        if (!draft.name.trim())
          throw Error(t("请填写网页标题。", "Provide a webpage title."));
        setStage("confirm");
      } else {
        const existing = data.categories.find((c) => c.id === destination);
        const result = await write(
          sitePath(project) + "/site-tasks/" + id + "/confirm",
          {
            page: draft,
            ...(existing
              ? { category_id: existing.id, category_version: existing.version }
              : { category }),
          },
        );
        saved(result.page.category_id);
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  function dismiss() {
    if (loading) void cancelSiteTask(project, id).catch(() => {});
    close();
  }
  async function signIn() {
    setBusy(true);
    setError(undefined);
    try {
      const task = await startSiteTask(project, "login", {
        url,
        account_id: account,
      });
      setLogin(task.id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  if (login)
    return (
      <SiteLogin
        project={project}
        id={login}
        input={{ url, account_id: account }}
        account={data.available_accounts.find((a) => a.id === account)}
        close={() => setLogin("")}
        saved={() => {
          setLogin("");
          setId("");
          setError(undefined);
        }}
      />
    );
  return (
    <Dialog
      title={
        stage === "input"
          ? t("网页分析", "Analyze webpage")
          : stage === "review"
            ? t("审阅分析结果", "Review analysis")
            : t("确认归入分类", "Confirm category")
      }
      close={dismiss}
      save={save}
      saveLabel={
        stage === "input"
          ? t("分析", "Analyze")
          : stage === "review"
            ? t("选择归属分类", "Choose category")
            : t("确认添加", "Confirm addition")
      }
      busy={busy || loading}
      layout="wide"
      dirty={!!draft}
    >
      <div className="form-stack site-form">
        <Notice error={error || task.error || task.data?.error?.message} />
        {stage === "input" && (
          <>
            <Field
              label={t("网页地址", "Webpage URL")}
              value={url}
              change={setUrl}
              type="url"
              required
            />
            <Select
              label={t("使用已登录的网站账号", "Use a signed-in site account")}
              value={account}
              change={setAccount}
              options={[
                { value: "", label: t("匿名分析", "Anonymous") },
                ...data.available_accounts
                  .filter((a) => a.enabled)
                  .map((a) => ({ value: a.id, label: siteAccountLabel(a, t) })),
              ]}
            />
            <Btn
              onPress={() => void signIn()}
              disabled={!url || !account || busy || loading}
            >
              {t("先登录此网页", "Sign in to this webpage")}
            </Btn>
            {loading && <Status value="running" />}
          </>
        )}
        {stage === "review" && draft && (
          <>
            <Field
              label={t("网页标题", "Page title")}
              value={draft.name}
              change={(v) => change("name", v)}
              required
            />
            <Field
              label={t("建议分类", "Suggested category")}
              value={category.name}
              change={(v) => setCategory((c) => ({ ...c, name: v }))}
            />
            <Field
              label={t("适用问题", "When to use")}
              value={category.description}
              change={(v) => setCategory((c) => ({ ...c, description: v }))}
              multiline
            />
            <SiteCountry
              value={draft.country || ""}
              change={(v) => change("country", v)}
            />
            {draft.protected && (
              <Select
                label={t("绑定账号", "Bound account")}
                value={draft.account_id || ""}
                change={(v) => change("account_id", v || null)}
                options={[
                  { value: "", label: t("稍后绑定", "Bind later") },
                  ...data.available_accounts.map((a) => ({ value: a.id, label: siteAccountLabel(a, t) })),
                ]}
              />
            )}
            {draft.protected && <SiteLoginOrigins value={draft.login_origins} change={value => change("login_origins", value)} />}
            <SiteOrigins purpose="navigation" httpsOnly={draft.protected} value={draft.allowed_origins} change={value => change("allowed_origins", value)} />
            <SiteFields
              value={draft.fields}
              change={(v) => change("fields", v)}
            />
            <TraceDisclosure title={t("页面依据", "Page evidence")}>
              <TraceFacts items={rows(task.data?.result.evidence).map(row => [
                str(rows(task.data?.result.page?.fields).find(field => field.key === row.field)?.label) || str(row.field),
                nodeName(object(row.observed)) || str(row.ref) || t("未记录", "Not recorded"),
              ])}/>
              <RawPayload title={t("原始页面依据", "Raw page evidence")} value={task.data?.result.evidence}/>
            </TraceDisclosure>
            <Toggle label={t("需要登录", "Requires sign-in")} value={draft.protected}
              change={value => change("protected", value)} disabled={busy} />
          </>
        )}
        {stage === "confirm" && (
          <>
            <p>
              <strong>{draft.name}</strong>
            </p>
            <p className="muted">{draft.url}</p>
            <Select
              label={t("归入分类", "Destination category")}
              value={destination}
              change={setDestination}
              options={[
                { value: "new", label: t("新建分类", "Create category") },
                ...data.categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            {destination === "new" ? (
              <>
                <Field
                  label={t("分类名称", "Category name")}
                  value={category.name}
                  change={(v) => setCategory((c) => ({ ...c, name: v }))}
                />
                <Field
                  label={t("适用问题", "When to use")}
                  value={category.description}
                  change={(v) => setCategory((c) => ({ ...c, description: v }))}
                  multiline
                />
              </>
            ) : (
              <p>
                {data.categories.find((c) => c.id === destination)?.description}
              </p>
            )}
            <p>
              {t(
                "查询字段保存在该网页入口。",
                "Query fields are saved on this webpage entry.",
              )}
            </p>
            <Btn onPress={() => setStage("review")}>
              {t("返回审阅", "Back to review")}
            </Btn>
            <Btn
              onPress={() => void refreshCatalog().catch(setError)}
              disabled={busy}
            >
              {t("刷新分类信息", "Refresh categories")}
            </Btn>
          </>
        )}
      </div>
    </Dialog>
  );
}
