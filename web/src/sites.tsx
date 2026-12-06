import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  FileSearch,
  Plus,
} from "lucide-react";
import { api, write } from "./api";
import { useApp } from "./state";
import {
  Btn,
  Confirm,
  DataTable,
  Empty,
  Head,
  Notice,
  Panel,
  Select,
  Toggle,
  ViewTabs,
} from "./ui";
import { SiteCountry } from "./site-fields";
import { SiteEditor } from "./site-editor";
import { SiteAnalysis } from "./site-analysis";
import { SiteLogin } from "./site-login";
import { SiteTrial } from "./site-trial";
import { SiteFlowStatus } from "./site-flow-status";
import { SiteNode } from "./site-node";
import { cancelSiteTask, startSiteTask } from "./site-task";
import { sitePath, sitePageInput, type SiteCatalog, type SitePage, type SiteScope } from "./site-types";

const empty: SiteCatalog = { categories: [], pages: [], accounts: [], available_accounts: [] };
export function Sites({
  mode = "categories",
}: {
  mode?: "categories" | "accounts";
}) {
  const { project } = useApp();
  const [scope, setScope] = useState<SiteScope>("public");
  const owner = scope === "project" ? project : "";
  return <ScopedSites key={scope + ":" + owner + ":" + mode} project={owner} mode={mode} scope={scope} changeScope={setScope} />;
}
function ScopedSites({ project, mode, scope, changeScope }: {
  project: string; mode: "categories" | "accounts"; scope: SiteScope; changeScope: (value: SiteScope) => void;
}) {
  const { t, setProject, projects, queryClient } = useApp();
  const [savingPage, setSavingPage] = useState("");
  const catalogKey = ["site-catalog", scope, project];
  const canUse = scope === "public" || !!project;
  const disposed = useRef(false);
  useEffect(() => { disposed.current = false; return () => { disposed.current = true; }; }, []);
  const catalog = useQuery<SiteCatalog>({
    queryKey: catalogKey,
    queryFn: () => api(sitePath(project) + "/site-catalog"),
    enabled: canUse,
    refetchInterval: query => query.state.data?.pages.some(page => ["learning", "repairing"].includes(page.flow?.state || "")) ? 1000 : false,
  });
  const data = catalog.data || empty;
  const [selected, setSelected] = useState("");
  const [editor, setEditor] = useState<{
    kind: "categories" | "pages" | "accounts";
    item?: any;
  } | null>(null);
  const [analysis, setAnalysis] = useState(false);
  const [login, setLogin] = useState<{ id: string; page: SitePage } | null>(
    null,
  );
  const [trial, setTrial] = useState<SitePage | null>(null);
  const [node, setNode] = useState<SitePage | null>(null);
  const [removing, setRemoving] = useState<{ kind: string; item: any } | null>(
    null,
  );
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const category =
    data.categories.find((c) => c.id === selected) || data.categories[0];
  useEffect(() => {
    setEditor(null);
    setAnalysis(false);
    setTrial(null);
    setNode(null);
    setLogin(null);
    setError(undefined);
  }, [project, mode]);
  useEffect(() => {
    if (!data.categories.some((c) => c.id === selected))
      setSelected(data.categories[0]?.id || "");
  }, [data.categories, selected]);
  async function refresh(categoryId?: string) {
    if (categoryId) setSelected(categoryId);
    setEditor(null);
    setAnalysis(false);
    setLogin(null);
    setTrial(null);
    setError(undefined);
    await catalog.refetch();
  }
  async function beginLogin(page: SitePage) {
    setBusy(true);
    setError(undefined);
    try {
      const task = await startSiteTask(project, "login", { page_id: page.id });
      if (disposed.current) { void cancelSiteTask(project, task.id).catch(() => {}); return; }
      setLogin({ id: task.id, page });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function updatePage(page: SitePage, patch: Partial<Pick<SitePage, "country" | "enabled">>) {
    if (savingPage) return;
    setSavingPage(page.id);
    setError(undefined);
    try {
      const saved = await write(
        sitePath(project) + "/site-pages/" + page.id,
        { ...sitePageInput(page), ...patch, expected_version: page.version },
        "PUT",
      );
      queryClient.setQueryData<SiteCatalog>(catalogKey, current => current && {
        ...current,
        pages: current.pages.map(value => value.id === page.id ? saved : value),
      });
      await catalog.refetch();
    } catch (e) {
      setError(e);
      await catalog.refetch();
    } finally {
      setSavingPage("");
    }
  }
  async function remove() {
    if (!removing) return;
    try {
      await api(
        sitePath(project) +
          "/site-" +
          removing.kind +
          "/" +
          removing.item.id +
          "?expected_version=" +
          removing.item.version,
        { method: "DELETE" },
      );
      setRemoving(null);
      await catalog.refetch();
    } catch (e) {
      setError(e);
      setRemoving(null);
    }
  }
  const pages = data.pages.filter((p) => p.category_id === category?.id);
  const states: Record<string, string> = {
    public: t("无需登录", "Public"),
    authenticated: t("已登录", "Signed in"),
    expired: t("已过期", "Expired"),
    unauthenticated: t("未登录", "Not signed in"),
  };
  return (
    <>
      <Head
        title={
          mode === "categories"
            ? t("站点分类", "Site categories")
            : t("网站账号", "Website accounts")
        }
        sub={
          mode === "categories"
            ? t(
                "按问题维护网页入口与本页参数。",
                "Organize webpages and their individual query parameters.",
              )
            : t(
                "维护站点凭据及其关联网页。",
                "Manage credentials and their bound webpages.",
              )
        }
      >
        {scope === "project" && <div className="site-project-select">
          <Select
            label={t("所属项目", "Project")}
            hideLabel
            disabled={!projects.length}
            value={project}
            change={setProject}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
          />
        </div>}
        {mode === "categories" && (
          <Btn primary onPress={() => setAnalysis(true)} disabled={!canUse}>
            <FileSearch />
            {t("网页分析", "Analyze webpage")}
          </Btn>
        )}
        <Btn
          primary={mode === "accounts"}
          onPress={() => setEditor({ kind: mode })}
          disabled={!canUse}
        >
          <Plus />
          {mode === "accounts"
            ? t("新建账号", "New account")
            : t("新建分类", "New category")}
        </Btn>
      </Head>
      <ViewTabs label={t("资源归属", "Resource scope")} value={scope} change={value => changeScope(value as SiteScope)}
        items={[["public", t("公共资源", "Public resources")], ["project", t("项目专属", "Project resources")]]}>
      <Notice error={error || catalog.error} />
      {!canUse ? (
        <Empty>{t("请先创建项目。", "Create a project first.")}</Empty>
      ) : catalog.isPending ? (
        <Empty>{t("加载中…", "Loading…")}</Empty>
      ) : mode === "categories" ? (
        <div className="site-catalog-grid">
          <Panel className="site-category-picker">
            <h2>{t("分类目录", "Categories")}</h2>
            {data.categories.map((c) => (
              <button
                key={c.id}
                className="row-link"
                aria-current={c.id === category?.id ? "page" : undefined}
                onClick={() => setSelected(c.id)}
              >
                {c.name}
                <small>
                  {data.pages.filter((p) => p.category_id === c.id).length}
                </small>
              </button>
            ))}
          </Panel>
          <Panel>
            {category ? (
              <>
                <div className="site-category-head">
                  <div>
                    <h2>{category.name}</h2>
                    <p className="muted">{category.description}</p>
                  </div>
                  <Btn
                    small
                    onPress={() =>
                      setEditor({ kind: "categories", item: category })
                    }
                  >
                    {t("编辑分类", "Edit category")}
                  </Btn>
                  <Btn
                    small
                    onPress={() =>
                      setRemoving({ kind: "categories", item: category })
                    }
                    aria-label={t("删除分类", "Delete category")}
                  >
                    {t("删除分类", "Delete category")}
                  </Btn>
                </div>
                <div className="form-actions">
                  <Btn primary onPress={() => setEditor({ kind: "pages" })}>
                    <Plus />
                    {t("添加网页", "Add webpage")}
                  </Btn>
                </div>
                {!pages.length ? (
                  <Empty>
                    {t("该分类还没有网页。", "This category has no webpages.")}
                  </Empty>
                ) : (
                  <DataTable
                    aria-label={t("分类下的网页", "Webpages in the category")}
                  >
                    <DataTable.Header>
                      {[
                        t("网页与查询字段", "Webpage and fields"),
                        t("国家 / 地区", "Country / region"),
                        t("账号与登录状态", "Account and sign-in"),
                        t("启用状态", "Enabled"),
                        t("操作", "Actions"),
                      ].map((label) => (
                        <DataTable.Column key={label}>{label}</DataTable.Column>
                      ))}
                    </DataTable.Header>
                    <DataTable.Body>
                      {pages.map((page) => (
                        <DataTable.Row key={page.id}>
                          <DataTable.Cell>
                            <b>{page.name}</b>
                            <small className="row-sub">{page.url}</small>
                            <div className="site-field-chips">
                              {page.fields.map((f) => (
                                <span key={f.key}>
                                  {f.label}
                                  {f.required ? " *" : ""}
                                </span>
                              ))}
                            </div>
                            <SiteFlowStatus page={page} project={project} changed={() => void catalog.refetch()} />
                          </DataTable.Cell>
                          <DataTable.Cell>
                            <SiteCountry
                              compact
                              label={
                                t("网页国家", "Webpage country") +
                                " " +
                                page.name
                              }
                              value={page.country}
                              change={(country) => void updatePage(page, { country })}
                              disabled={!!savingPage}
                            />
                          </DataTable.Cell>
                          <DataTable.Cell>
                            {data.available_accounts.find((a) => a.id === page.account_id)
                              ?.name || "—"}
                            <span className="row-sub">
                              {states[page.login_state] ||
                                states.unauthenticated}
                            </span>
                            {page.verified_at && (
                              <small className="row-sub">
                                {new Date(page.verified_at).toLocaleString()}
                              </small>
                            )}
                          </DataTable.Cell>
                          <DataTable.Cell>
                            <div className="site-enabled-control">
                              <Toggle small hideLabel label={t("启用网页", "Enable webpage") + " " + page.name}
                                value={page.enabled} change={enabled => void updatePage(page, { enabled })} disabled={!!savingPage || page.node?.can_enable !== true} />
                              <span>{page.enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}</span>
                            </div>
                          </DataTable.Cell>
                          <DataTable.Cell>
                            <div className="table-actions site-row-actions">
                              {page.protected &&
                                (page.account_id ? (
                                  <Btn
                                    small
                                    onPress={() => void beginLogin(page)}
                                    disabled={busy || !!savingPage || ["learning", "repairing"].includes(page.flow?.state || "")}
                                  >
                                    {page.login_state === "authenticated"
                                      ? t("核验登录", "Verify sign-in")
                                      : t("登录", "Sign in")}
                                  </Btn>
                                ) : (
                                  <Btn
                                    small
                                    disabled={!!savingPage}
                                    onPress={() =>
                                      setEditor({ kind: "pages", item: page })
                                    }
                                  >
                                    {t("绑定账号", "Bind account")}
                                  </Btn>
                                ))}
                              {page.node && <Btn small onPress={() => setTrial(page)} disabled={!!savingPage || !page.node.can_trial}>{t("试用", "Trial")}</Btn>}
                              <Btn small onPress={() => setNode(page)} disabled={!!savingPage || page.node?.state === "testing"}>{page.node ? t("更换脚本", "Replace script") : t("上传脚本", "Upload script")}</Btn>
                              <Btn
                                small
                                disabled={!!savingPage}
                                onPress={() =>
                                  setEditor({ kind: "pages", item: page })
                                }
                                aria-label={
                                  t("编辑网页", "Edit webpage") +
                                  " " +
                                  page.name
                                }
                              >
                                {t("编辑", "Edit")}
                              </Btn>
                              <Btn
                                small
                                disabled={!!savingPage}
                                onPress={() =>
                                  setRemoving({ kind: "pages", item: page })
                                }
                                aria-label={
                                  t("移除网页", "Remove webpage") +
                                  " " +
                                  page.name
                                }
                              >
                                {t("移除", "Remove")}
                              </Btn>
                            </div>
                          </DataTable.Cell>
                        </DataTable.Row>
                      ))}
                    </DataTable.Body>
                  </DataTable>
                )}
              </>
            ) : (
              <Empty>
                {t(
                  "创建分类或分析一个网页以开始。",
                  "Create a category or analyze a webpage to begin.",
                )}
              </Empty>
            )}
          </Panel>
        </div>
      ) : (
        <Panel>
          <DataTable aria-label={t("网站账号列表", "Website accounts")}>
            <DataTable.Header>
              {[
                t("账号", "Account"),
                t("用户名", "Username"),
                t("密码", "Password"),
                t("关联网页", "Bound webpages"),
                t("操作", "Actions"),
              ].map((label) => (
                <DataTable.Column key={label}>{label}</DataTable.Column>
              ))}
            </DataTable.Header>
            <DataTable.Body>
              {data.accounts.map((account) => (
                <DataTable.Row key={account.id}>
                  <DataTable.Cell>
                    {account.name}
                    {!account.enabled && (
                      <small className="row-sub">
                        {t("已停用", "Disabled")}
                      </small>
                    )}
                  </DataTable.Cell>
                  <DataTable.Cell>
                    {account.username
                      ? account.username.slice(0, 1) +
                        "•••" +
                        (account.username.includes("@")
                          ? account.username.slice(
                              account.username.indexOf("@"),
                            )
                          : "")
                      : "—"}
                  </DataTable.Cell>
                  <DataTable.Cell>
                    {account.has_secret
                      ? t("已配置", "Configured")
                      : t("未配置", "Not set")}
                  </DataTable.Cell>
                  <DataTable.Cell>
                    {data.pages
                      .filter((p) => p.account_id === account.id)
                      .map((p) => (
                        <div key={p.id}>{p.name}</div>
                      ))}
                  </DataTable.Cell>
                  <DataTable.Cell>
                    <div className="table-actions site-row-actions">
                      <Btn
                        small
                        onPress={() =>
                          setEditor({ kind: "accounts", item: account })
                        }
                      >
                        {t("编辑", "Edit")}
                      </Btn>
                      <Btn
                        small
                        aria-label={
                          t("删除账号", "Delete account") + " " + account.name
                        }
                        onPress={() =>
                          setRemoving({ kind: "accounts", item: account })
                        }
                      >
                        {t("删除", "Delete")}
                      </Btn>
                    </div>
                  </DataTable.Cell>
                </DataTable.Row>
              ))}
            </DataTable.Body>
          </DataTable>
        </Panel>
      )}
      </ViewTabs>
      {editor && (
        <SiteEditor
          {...{ project, data }}
          kind={editor.kind}
          item={editor.item}
          category={category?.id}
          close={() => setEditor(null)}
          saved={() => void refresh()}
        />
      )}
      {analysis && (
        <SiteAnalysis
          {...{ project, data }}
          close={() => setAnalysis(false)}
          saved={(c) => void refresh(c)}
          refreshCatalog={() => catalog.refetch()}
        />
      )}
      {login && (
        <SiteLogin
          {...{ project }}
          id={login.id}
          input={{ page_id: login.page.id }}
          account={data.available_accounts.find((a) => a.id === login.page.account_id)}
          close={() => {
            setLogin(null);
            void catalog.refetch();
          }}
          saved={() => void refresh()}
        />
      )}
      {trial && (
        <SiteTrial
          project={project}
          page={trial}
          close={() => setTrial(null)}
          saved={() => void catalog.refetch()}
        />
      )}
      {removing && (
        <Confirm
          title={t("删除配置？", "Delete this configuration?")}
          close={() => setRemoving(null)}
          confirm={() => void remove()}
        >
          {removing.item.name}
        </Confirm>
      )}
      {node && <SiteNode project={project} page={node} close={() => setNode(null)} saved={() => void refresh()} />}
    </>
  );
}
