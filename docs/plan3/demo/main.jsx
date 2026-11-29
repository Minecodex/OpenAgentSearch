import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, Check, ChevronRight, ExternalLink, FileSearch, FlaskConical, Folder, Globe, KeyRound, Languages, Layers, Moon, Plus, ShieldCheck, Sun } from 'lucide-react';
import { Brand } from '../../../web/src/brand';
import { Browser } from './browser';
import { AccountEditor, CategoryEditor, PageEditor, RemoveEditor } from './editors';
import { localName, pageStatus, playgroundUrl, projects, revision, saveTrialMethod, targetFor, verifyBinding, writePage } from './model.mjs';
import { Analysis } from './analysis';
import { definitionKey } from './fields.mjs';
import { Trial } from './trial';
import { openRepository } from './storage.mjs';
import { Btn, message } from './ui';
import { Accounts, Categories } from './workspace';

const repoReady = openRepository();
const initialLocation = new URLSearchParams(window.location.search);
const appearance = 'openagentsearch.plan3.offline.v1.';
function preference(key, fallback) {
  try { return JSON.parse(localStorage.getItem(appearance + key)) ?? fallback; } catch { return fallback; }
}
function useCatalog() {
  const [state, setState] = useState(null);
  const [repository, setRepository] = useState(null);
  useEffect(() => {
    let active = true;
    let unsubscribe;
    repoReady.then(async repo => {
      const refresh = async () => { const updated = await repo.read(); if (active) receive(updated); };
      unsubscribe = repo.subscribe(refresh);
      if (!active) { unsubscribe(); return; }
      setRepository(repo); await refresh();
    });
    return () => { active = false; unsubscribe?.(); };
  }, []);
  function receive(updated) { setState(current => current && current.revision > updated.revision ? current : updated); }
  async function update(project, edit) { receive(await repository.update(project, edit)); }
  return { state, repository, update };
}

function App() {
  const [english, setEnglish] = useState(() => preference('english', false));
  const [dark, setDark] = useState(() => preference('dark', matchMedia('(prefers-color-scheme: dark)').matches));
  const [project, setProject] = useState(() => Object.hasOwn(projects,initialLocation.get('project')) ? initialLocation.get('project') : 'research');
  const [section, setSection] = useState('categories');
  const [selected, setSelected] = useState(() => initialLocation.get('category') || 'tickets');
  const [editor, setEditor] = useState(null);
  const [login, setLogin] = useState(null);
  const [trialId, setTrialId] = useState(() => initialLocation.get('trial') || null);
  const [highlight, setHighlight] = useState('');
  const [notice, setNotice] = useState(null);
  const [problem, setProblem] = useState(null);
  const [now, setNow] = useState(Date.now);
  const focusRow = useRef(null);
  const { state, repository, update } = useCatalog();
  const data = state?.projects[project];
  const category = data?.categories.find(item => item.id === selected) || data?.categories[0];
  const trialPage = trialId && category?.pages.find(item => item.id === trialId);
  const trialAccount = trialPage && data.accounts.find(item => item.id===trialPage.account);
  const account = login && data?.accounts.find(item => item.id === login.target.account);
  const loginPage = login && category?.pages.find(item => item.id === login.target.pageId);
  const bindingChanged = login && (!account?.enabled || account.version !== login.target.version ||
    !loginPage?.protected || loginPage.url !== login.target.url || loginPage.account !== account.id);
  const t = (zh, en) => english ? en : zh;
  const title = login ? t('网页登录', 'Webpage sign-in') : trialId ? t('网页试查','Webpage trial') : section === 'accounts' ? t('网站账号','Website accounts') : t('站点分类','Site categories');
  const write = edit => update(project, edit);
  useEffect(() => {
    if (!category) return;
    const url = new URL(window.location.href);
    if (section==='categories') url.searchParams.set('category',category.id);
    else url.searchParams.delete('category');
    if (trialPage) url.searchParams.set('trial',trialPage.id);
    else url.searchParams.delete('trial');
    if (project!=='research') url.searchParams.set('project',project); else url.searchParams.delete('project');
    if (url.href!==window.location.href) {
      try { history.replaceState(null,'',url); } catch { /* File previews can restrict URL changes. */ }
    }
  },[project,section,category?.id,trialPage?.id]);
  useEffect(() => {
    document.documentElement.lang = english ? 'en' : 'zh-CN';
    document.title = title + ' · OpenAgentSearch';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', dark);
    try { localStorage.setItem(appearance + 'english', JSON.stringify(english)); localStorage.setItem(appearance + 'dark', JSON.stringify(dark)); } catch { /* optional preferences */ }
  }, [english,dark,title]);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    window.addEventListener('focus', refresh);
    const next = Math.min(...Object.values(data?.sessions || {}).map(item => item.until).filter(until => until > now));
    const alarm = Number.isFinite(next) ? setTimeout(refresh, Math.max(1, next - Date.now() + 1)) : null;
    return () => { window.removeEventListener('focus', refresh); clearTimeout(alarm); };
  }, [data,now]);
  useEffect(() => {
    if (!login && !trialId && !editor && focusRow.current) {
      document.querySelector('tr[data-page-id="' + CSS.escape(focusRow.current) + '"]')?.focus();
      focusRow.current = null;
    }
  }, [selected,section,login,trialId,editor,highlight]);
  function navigate(next) {
    setSection(next); setEditor(null); setLogin(null); setTrialId(null); setHighlight(''); setNotice(null); setProblem(null);
  }
  function chooseCategory(id) { navigate('categories'); setSelected(id); }
  function returnToRow(categoryId, pageId, confirmation) {
    chooseCategory(categoryId); setHighlight(pageId); setNotice(confirmation || null);
    focusRow.current = pageId; setNow(Date.now());
  }
  function launch(target) {
    const page = category.pages.find(item => item.id === target.pageId);
    if (!page) return;
    setNotice(null); setProblem(null);
    setTrialId(null);
    setLogin({ target, reuse: pageStatus(project,category,page,data) === 'valid' });
  }
  async function verified(reuse) {
    const target = login.target;
    await write(draft => verifyBinding(draft,target,Date.now(),reuse));
    returnToRow(target.categoryId,target.pageId, { name:target.name, text: ['已登录','Signed in'] });
  }
  async function expire(target) {
    try {
      await write(draft => { const session = draft.sessions[target.key]; if (session) session.until = 0; });
      returnToRow(target.categoryId,target.pageId,{ name:target.name, text:['已过期','Expired'] });
    } catch (error) { setProblem(error); }
  }
  function saveIssue() {
    const target = login.target;
    return write(draft => {
      const current = draft.categories.find(item => item.id === target.categoryId)?.pages.find(item => item.id === target.pageId);
      if (current?.url !== target.url || current?.account !== target.account) throw Error('changed');
      draft.issues[target.pageId] = 'identity';
    });
  }
  function openEditor(value) { setNotice(null); setProblem(null); setEditor(value); }
  async function changeCountry(page,country) {
    try {await write(draft=>writePage(draft,category.id,{...page,country},revision(page)));}
    catch(error){setProblem(error);}
  }
  const explanation = section === 'accounts' ?
    t('配置项目可使用的账号与凭据，查看已绑定的网页。','Manage project credentials and the webpages that use them.') :
    t('按问题类型维护查询入口，在网页行查看和处理登录状态。','Organize source webpages by question type and manage sign-in on each row.');
  return <div className="app-shell"><aside className="rail"><div className="brand-area"><Brand/></div>
    <div className="rail-label">{t('运行','Operations')}</div><a className="playground-link" data-testid="playground" href={playgroundUrl(window.location)} target="_blank" rel="noopener noreferrer">
      <FlaskConical/>{t('检索调试','Playground')}<ExternalLink/></a>
    <div className="rail-label resources-label">{t('资源配置','Resources')}</div><nav aria-label={t('资源配置','Resources')}>
      <button data-testid="nav-categories" aria-current={section === 'categories' ? 'page' : undefined} onClick={() => navigate('categories')}><Layers/>{t('站点分类','Site categories')}</button>
      <button data-testid="nav-accounts" aria-current={section === 'accounts' ? 'page' : undefined} onClick={() => navigate('accounts')}><KeyRound/>{t('网站账号','Website accounts')}</button></nav>
    <div className="rail-foot"><ShieldCheck/><div><b>{t('本地交互演示','Local simulation')}</b><small>{repository?.persistent === false ? t('本次标签页内保存','Saved in this tab only') : t('使用演示凭据和站点','Use sample sites and credentials')}</small></div></div></aside>
    <div className="main-shell"><header className="topbar"><div className="crumb"><Globe/><span className="crumb-home">{t('管理台','Console')}</span><ChevronRight className="crumb-home"/>
      <span>{t('资源配置','Resources')}</span>{login && <><ChevronRight className="crumb-trail"/><span className="crumb-trail">{localName(category?.name,t)}</span></>}</div>
      <div className="tools"><label className="project-select"><Folder/><select aria-label={t('所属项目','Project')} data-testid="project" value={project} onChange={e => { navigate('categories'); setSelected('tickets'); setProject(e.target.value); }}>
        {Object.entries(projects).map(([id,name]) => <option key={id} value={id}>{t(...name)}</option>)}</select></label>
        <button onClick={() => setEnglish(value => !value)} aria-label={english ? '切换中文' : 'Switch to English'}><Languages/>{english ? '中文' : 'EN'}</button>
        <button onClick={() => setDark(value => !value)} aria-label={dark ? t('切换浅色','Use light theme') : t('切换深色','Use dark theme')}>{dark ? <Sun/> : <Moon/>}</button></div></header>
    <main><header className="page-head"><div><h1>{title}</h1><p>{login || trialId ? localName(category?.name,t) + ' / ' + localName(login ? login.target.name : trialPage?.name,t) : explanation}</p></div>
      {data && (login || trialId ? <Btn id="back-category" onPress={() => returnToRow(category.id,login ? login.target.pageId : trialId)}><ArrowLeft/>{t('返回分类','Back to category')}</Btn> :
        <div className="page-actions">{section==='categories' && <Btn primary id="analyze-page" onPress={()=>openEditor({kind:'analysis'})}><FileSearch/>{t('网页分析','Analyze webpage')}</Btn>}
          <Btn primary={section==='accounts'} id={section === 'accounts' ? 'new-account' : 'new-category'} onPress={() => openEditor({ kind:section === 'accounts' ? 'account' : 'category' })}><Plus/>{section === 'accounts' ? t('新建账号','New account') : t('新建分类','New category')}</Btn></div>)}</header>
      {notice && <p className="notice" role="status"><Check/>{localName(notice.name,t)} · {t(...notice.text)}</p>}
      {problem && <p className="error" role="alert">{message(problem,t)}</p>}
      {!data ? <p role="status">{t('正在加载本地配置…','Loading local configuration…')}</p> :
        bindingChanged ? <p role="alert" className="error">{message(Error('changed'),t)}</p> :
        login && account ? <div className="login-grid"><section className="board"><div className="panel-title"><h2><KeyRound/>{t('当前绑定','Current binding')}</h2></div>
          <dl className="binding-data">{[[t('所属分类','Category'),localName(category.name,t)], [t('目标网页','Webpage'),localName(login.target.name,t)],
            [t('访问入口','Entry URL'),login.target.url], [t('站点账号','Account'),localName(account.name,t)]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          <div className="settings-foot"><ShieldCheck/>{t('登录在本地模拟，使用演示凭据即可。','Sign-in is simulated locally. Use demo credentials.')}</div></section>
          <Browser key={login.target.pageId} {...{ t,english,account,repository }} target={login.target} reuse={login.reuse} onSave={verified} onIssue={saveIssue}/>
        </div> :
        trialId ? (trialPage ? <Trial key={JSON.stringify([project,definitionKey(category,trialPage),trialAccount?.version,pageStatus(project,category,trialPage,data,now)])}
            {...{t,english,category}} page={trialPage} access={pageStatus(project,category,trialPage,data,now)} bound={trialAccount?.enabled} accountVersion={trialAccount?.version}
            accessFor={page=>pageStatus(project,category,page,data)}
            back={() => returnToRow(category.id,trialId)} signIn={() => launch(targetFor(project,category.id,trialPage,trialAccount))}
            onSave={proposal => write(draft => saveTrialMethod(draft,project,category.id,trialPage.id,proposal))}/> : <p role="alert">{message(Error('changed'),t)}</p>) :
        section === 'accounts' ? <Accounts {...{t,data}} edit={item => openEditor({ kind:'account',item })} openPage={returnToRow}/> :
          <Categories {...{t,project,data,category,now,highlight,expire}} onCountry={changeCountry} select={chooseCategory} editor={openEditor} login={launch} trial={page => {setNotice(null);setTrialId(page.id);}}/>}
    </main></div>
    {editor?.kind === 'category' && <CategoryEditor t={t} category={editor.item} update={write} finish={chooseCategory} close={() => setEditor(null)}/>}
    {editor?.kind === 'page' && <PageEditor t={t} category={category} page={editor.item} data={data} update={write} finish={returnToRow} close={() => setEditor(null)}/>}
    {editor?.kind === 'account' && <AccountEditor t={t} account={editor.item} repository={repository} update={write} finish={() => setEditor(null)} close={() => setEditor(null)}/>}
    {editor?.kind === 'remove' && <RemoveEditor t={t} category={category} page={editor.item} update={write} close={() => setEditor(null)}/>}
    {editor?.kind === 'analysis' && <Analysis t={t} data={data} update={write} finish={(...args)=>{setEditor(null);returnToRow(...args);}} close={()=>setEditor(null)}/>}
  </div>;
}
createRoot(document.getElementById('app')).render(<App/>);
