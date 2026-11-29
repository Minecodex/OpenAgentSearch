import React from 'react';
import { BookOpen, CloudSun, Ellipsis, FlaskConical, Folder, FolderOpen, Globe, KeyRound, LockKeyhole, LogIn, Pencil, Plus, ShieldCheck, Ticket, TimerReset, TrainFront, Trash2, UserRound } from 'lucide-react';
import { definitionKey, displayField } from './fields.mjs';
import { accountUses, localName, pageStatus, targetFor } from './model.mjs';
import { Btn, Pill } from './ui';
import { countryOptions } from './countries.mjs';

const categoryIcons = { tickets: Ticket, standards: BookOpen, weather: CloudSun, stations:TrainFront };
const statusText = {
  public: ['无需登录','Public'], missing: ['未登录','Not signed in'], valid: ['已登录','Signed in'], expired: ['已过期','Expired'],
};
function initial(username) {
  if (!username) return '—';
  const at = username.indexOf('@');
  return at > 0 ? username.slice(0,1) + '•••' + username.slice(at) : username.slice(0,1) + '•••' + username.slice(-1);
}
function RowMenu({ t, edit, expire, remove, id }) {
  const menu = React.useRef(null);
  function invoke(action) { menu.current.open = false; action(); }
  return <details className="row-menu" ref={menu} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={event => {
    if (event.key === 'Escape') { menu.current.open = false; menu.current.querySelector('summary').focus(); }
  }}>
    <summary title={t('更多操作','More actions')} aria-label={t('更多网页操作','More webpage actions')} data-testid={'menu-' + id}><Ellipsis/></summary>
    <div><button onClick={() => invoke(edit)}><Pencil/>{t('编辑网页','Edit webpage')}</button>
      {expire && <button onClick={() => invoke(expire)}><TimerReset/>{t('模拟登录过期','Simulate expiry')}</button>}
      <button onClick={() => invoke(remove)}><Trash2/>{t('从分类移除','Remove from category')}</button></div>
  </details>;
}
function PageRow({ t, project, category, page, data, now, highlight, edit, remove, login, expire, trial, onCountry, countries }) {
  const account = data.accounts.find(item => item.id === page.account);
  const state = pageStatus(project, category, page, data, now);
  const target = targetFor(project, category.id, page, account);
  const session = data.sessions[target.key];
  const canLogin = account?.enabled;
  const reason = data.issues[page.id] === 'identity' ? t('返回账号不匹配','Identity mismatch') :
    page.protected && account && !account.enabled ? t('绑定账号已停用','Bound account disabled') : '';
  return <tr data-page-id={page.id} tabIndex={-1} className={highlight === page.id ? 'recent-row' : ''}>
    <td><div className="web-title"><Globe/><b>{localName(page.name,t)}</b></div><small className="entry-url">{page.url}</small>
      <div className="page-field-list">{page.fields.map(f=><span key={f.key}>{displayField(f,t)}{f.required?' *':''}</span>)}</div>
      {page.trialMethod && <small className="row-note">{page.trialMethod.definition===definitionKey(category,page) ? t('样例方法已验证','Sample method verified') : t('查询配置已变更，待复验','Query configuration changed; retest')}</small>}</td>
    <td data-label={t('国家 / 地区','Country / region')}><select aria-label={t('网页国家','Webpage country')+' '+localName(page.name,t)} value={page.country || ''} onChange={e=>onCountry(page,e.target.value)}>
      <option value="">{t('默认','Default')}</option>{countries.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select>
      <small className="row-note">{page.protected ? account ? localName(account.name,t) : t('待绑定账号','Unassigned account') : t('公开访问','Public access')}</small></td>
    <td data-label={t('登录状态','Sign-in status')}><Pill tone={state === 'valid' ? 'good' : state === 'expired' ? 'warn' : 'neutral'}>{t(...statusText[state])}</Pill>
      {reason ? <small className="row-note error">{reason}</small> : session?.checked && page.protected &&
        <small className="row-note">{t('最近核验','Checked')} <time dateTime={new Date(session.checked).toISOString()} title={new Date(session.checked).toLocaleString()}>
          {new Date(session.checked).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}</time></small>}</td>
    <td><div className="row-actions">
      <Btn small id={'trial-'+page.id} onPress={() => trial(page)}><FlaskConical/>{t('试查','Trial')}</Btn>
      {page.protected && (canLogin ? <Btn small id={'login-' + page.id} onPress={() => login(target)}>{state === 'valid' ? <ShieldCheck/> : <LogIn/>}
        {state === 'valid' ? t('核验','Verify') : state === 'expired' ? t('重新登录','Sign in again') : t('登录','Sign in')}</Btn> :
        <Btn small onPress={edit}><KeyRound/>{t('绑定账号','Bind account')}</Btn>)}
      <RowMenu t={t} id={page.id} edit={edit} remove={remove} expire={state === 'valid' ? () => expire(target) : null}/>
    </div></td>
  </tr>;
}
export function Categories({ t, project, data, category, select, editor, login, expire, now, highlight, trial, onCountry }) {
  const CategoryIcon = categoryIcons[category.id] || FolderOpen;
  const countries=countryOptions(t);
  return <div className="catalog-grid">
    <aside className="board category-picker"><div className="panel-title"><h2><Folder/>{t('分类目录','Categories')}</h2><span className="counter">{data.categories.length}</span></div>
      <div className="category-list">{data.categories.map(item => {
        const Icon = categoryIcons[item.id] || Folder;
        return <button key={item.id} aria-current={category.id === item.id ? 'true' : undefined} data-testid={'category-' + item.id} onClick={() => select(item.id)}>
          <Icon/><span>{localName(item.name,t)}</span><small>{item.pages.length}</small></button>;
      })}</div></aside>
    <section className="board category-detail">
      <div className="category-head"><span className="category-mark"><CategoryIcon/></span><div><h2>{localName(category.name,t)}</h2>
        {category.description && <p>{localName(category.description,t)}</p>}</div>
        <Btn small id="edit-category" onPress={() => editor({ kind:'category', item:category })}><Pencil/>{t('编辑分类','Edit category')}</Btn></div>
      <div className="panel-title page-collection-title"><h2>{t('分类下的网页','Webpages')}<small>{category.pages.length}</small></h2>
        <Btn small primary id="add-page" onPress={() => editor({ kind:'page' })}><Plus/>{t('添加网页','Add webpage')}</Btn></div>
      {category.pages.length ? <div className="table-wrap"><table className="resource-table web-table"><thead><tr>
        <th>{t('网页及查询字段','Webpage and query fields')}</th><th>{t('国家与账号','Country and account')}</th><th>{t('登录状态','Sign-in status')}</th><th>{t('操作','Actions')}</th>
      </tr></thead><tbody>{category.pages.map(page => <PageRow key={page.id} {...{ t, project, category, page, data, now, highlight, login, expire, trial, onCountry, countries }}
        edit={() => editor({ kind:'page', item:page })} remove={() => editor({ kind:'remove', item:page })}/>)}</tbody></table></div>
        : <div className="empty"><Globe/><h3>{t('这个分类还没有网页','This category has no webpages')}</h3><p>{t('添加查询入口或正文地址后，即可在该行绑定账号和登录。','Add a query or article URL to bind an account and sign in from its row.')}</p></div>}
    </section>
  </div>;
}

export function Accounts({ t, data, edit, openPage }) {
  return <section className="board"><div className="panel-title"><h2><UserRound/>{t('账号列表','Account list')}<small>{data.accounts.length}</small></h2></div>
    <div className="table-wrap"><table className="resource-table accounts-table"><thead><tr>
      <th>{t('账号别名','Account name')}</th><th>{t('用户名 / 手机号','Username / phone')}</th><th>{t('密码','Password')}</th><th>{t('关联网页','Bound webpages')}</th><th>{t('操作','Actions')}</th>
    </tr></thead><tbody>{data.accounts.map(account => {
      const uses = accountUses(data, account.id);
      return <tr key={account.id} data-account-id={account.id}><td><b>{localName(account.name,t)}</b>
        {!account.enabled && <small className="row-note">{t('已停用','Disabled')}</small>}</td>
        <td data-label={t('用户名 / 手机号','Username / phone')}>{initial(account.username)}</td><td data-label={t('密码','Password')}><span className="secret-state">{account.secret && <LockKeyhole/>}{account.secret ? t('已配置','Configured') : t('未配置','Not set')}</span></td>
        <td data-label={t('关联网页','Bound webpages')}>{uses.length ? <div className="usage-list">{uses.map(({category,page}) => <button key={category.id + page.id} className="link" onClick={() => openPage(category.id,page.id)}>
          {localName(category.name,t)} › {localName(page.name,t)}</button>)}</div> : <span className="sub">{t('尚未绑定','Unassigned')}</span>}</td>
        <td><Btn small onPress={() => edit(account)}><Pencil/>{t('编辑','Edit')}</Btn></td></tr>;
    })}</tbody></table></div>
  </section>;
}
