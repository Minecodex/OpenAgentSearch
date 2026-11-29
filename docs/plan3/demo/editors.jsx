import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { newId, QueryFields, CountrySelect } from './field-editor';
import { countryOptions } from './countries.mjs';
import { localName, removePage, revision, writeAccount, writeCategory, writePage } from './model.mjs';
import { Btn, Field, message } from './ui';

const edited = (before, text, t) => text.trim() === localName(before, t) ? before || '' : text.trim();

export function Editor({ title, t, onClose, onSubmit, children, confirm }) {
  const ref = useRef(null);
  const submitting = useRef(false);
  const heading = useId();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    dialog.querySelector('.editor-fields input, .editor-fields select')?.focus();
    return () => dialog.close();
  }, []);
  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError(null);
    try { await onSubmit(); }
    catch (problem) { setError(problem); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <dialog className="editor" ref={ref} aria-labelledby={heading} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={submit}><div className="panel-title"><h2 id={heading}>{title}</h2>
      <Btn small iconOnly label={t('关闭','Close')} onPress={onClose} disabled={busy}><X/></Btn></div>
      <div className="editor-fields">{children}{error && <p className="error" role="alert">{message(error, t)}</p>}</div>
      <div className="editor-actions"><Btn onPress={onClose} disabled={busy}>{t('取消','Cancel')}</Btn>
        <Btn primary type="submit" disabled={busy} id="save">{confirm || t('保存','Save')}</Btn></div>
    </form></dialog>;
}

export function CategoryEditor({ t, category, update, finish, close }) {
  const [name,setName]=useState(localName(category?.name,t));
  const [description,setDescription]=useState(localName(category?.description,t));
  async function save() {
    const id=category?.id || newId();
    await update(data=>writeCategory(data,{id,name:edited(category?.name,name,t),
      description:edited(category?.description,description,t)},revision(category)));
    finish(id);
  }
  return <Editor t={t} title={category?t('编辑分类','Edit category'):t('新建分类','New category')} onClose={close} onSubmit={save}>
    <Field label={t('分类名称','Category name')}><input required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></Field>
    <Field label={t('适用问题','When to use')}><textarea rows={3} maxLength={400} value={description} onChange={e=>setDescription(e.target.value)}/></Field>
  </Editor>;
}

export function PageEditor({ t, category, page, data, update, finish, close }) {
  const [name,setName]=useState(localName(page?.name,t));
  const [url,setUrl]=useState(page?.url || '');
  const [isProtected,setProtected]=useState(page?.protected ?? true);
  const [account,setAccount]=useState(page?.account || '');
  const [country,setCountry]=useState(page?.country || '');
  const [fields,setFields]=useState(()=>structuredClone(page?.fields || []));
  async function save() {
    const id=page?.id || newId();
    await update(data=>writePage(data,category.id,{id,name:edited(page?.name,name,t),url,
      protected:isProtected,account,country,fields,resultFields:page?.resultFields},revision(page)));
    finish(category.id,id);
  }
  return <Editor t={t} title={page?t('编辑网页','Edit webpage'):t('添加网页','Add webpage')} onClose={close} onSubmit={save}>
    <Field label={t('网页名称','Page title')}><input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></Field>
    <Field label={t('查询或正文入口 URL','Query or article URL')}><input required type="url" placeholder="https://…" autoComplete="off" value={url} onChange={e=>setUrl(e.target.value)}/></Field>
    <CountrySelect t={t} value={country} onChange={setCountry} options={countryOptions(t)}/>
    <Field label={t('访问方式','Access mode')}><select value={isProtected?'login':'public'} onChange={e=>setProtected(e.target.value==='login')}>
      <option value="login">{t('需要登录','Sign-in required')}</option><option value="public">{t('无需登录','Public access')}</option></select></Field>
    {isProtected && <Field label={t('绑定账号','Bound account')}><select value={account} onChange={e=>setAccount(e.target.value)}>
      <option value="">{t('稍后绑定','Bind later')}</option>{data.accounts.map(item=><option key={item.id} value={item.id} disabled={!item.enabled && item.id!==account}>{localName(item.name,t)}</option>)}</select></Field>}
    <QueryFields t={t} fields={fields} onChange={setFields}/>
  </Editor>;
}

export function AccountEditor({ t, account, repository, update, finish, close }) {
  const [name, setName] = useState(localName(account?.name, t));
  const [username, setUsername] = useState(account?.username || '');
  const [password, setPassword] = useState('');
  const [clear, setClear] = useState(false);
  const [enabled, setEnabled] = useState(account?.enabled ?? true);
  async function save() {
    const id = account?.id || newId();
    const replacement = clear ? null : password ? await repository.seal(password) : undefined;
    await update(data => writeAccount(data, { id, name: edited(account?.name, name, t), username: username.trim(), enabled }, replacement, revision(account)));
    setPassword('');
    finish();
  }
  return <Editor t={t} title={account ? t('编辑网站账号','Edit website account') : t('新建网站账号','New website account')} onClose={close} onSubmit={save}>
    <Field label={t('账号别名','Account name')}><input required maxLength={80} value={name} onChange={e => setName(e.target.value)}/></Field>
    <Field label={t('用户名、邮箱或手机号','Username, email or phone')}><input maxLength={200} autoComplete="off" value={username} onChange={e => setUsername(e.target.value)}/></Field>
    <Field label={t('密码','Password')}><input type="password" autoComplete="new-password" disabled={clear}
      placeholder={account?.secret ? t('留空保留现有密码','Leave blank to keep password') : t('扫码或 SSO 账号可留空','Optional for QR or SSO')}
      value={password} onChange={e => setPassword(e.target.value)}/></Field>
    {account?.secret && <label className="check"><input type="checkbox" checked={clear} onChange={e => { setClear(e.target.checked); setPassword(''); }}/>{t('清除现有密码','Clear saved password')}</label>}
    <label className="check"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)}/>{t('启用账号','Enable account')}</label>
    <p className="sub">{t('请使用演示账号和密码。网站登录在本地模拟。','Use demo credentials. Site sign-in is simulated locally.')}</p>
  </Editor>;
}
export function RemoveEditor({ t, category, page, update, close }) {
  return <Editor t={t} title={t('从分类移除网页','Remove webpage from category')} onClose={close} confirm={t('移除网页','Remove webpage')}
    onSubmit={async () => { await update(data => removePage(data, category.id, page.id, revision(page))); close(); }}>
    <p>{localName(category.name,t)} › <strong>{localName(page.name,t)}</strong></p>
    <p className="sub">{t('本次移除只作用于当前分类的这个入口。','This removes this entry from the current category only.')}</p>
  </Editor>;
}
