import { labelNames, normal } from './fields.mjs';
import { canonical, fieldConcept, labelConcept, stationCities } from './trial-language.mjs';

const visible = element => !element.disabled && !element.closest('[hidden],[inert]') && element.getClientRects().length > 0;
const accessName = element => element.getAttribute('aria-label') || element.labels?.[0]?.textContent.trim() ||
  (element.tagName==='INPUT' && element.type==='submit' ? element.value : element.textContent.trim());
function isQueryAction(button) {
  const label = accessName(button);
  if (button.type==='reset' || /下单|付款|预订|删除|购买|支付|\b(?:book|pay|buy|delete|reserve)\b/i.test(label)) return false;
  return /^(?:查询|查找|搜索|检索|筛选|查看|显示)|^(?:find|search|look up|filter|show|view)\b/i.test(label) ||
    (button.type==='submit' && button.form?.getAttribute('role')==='search' && !!label);
}
function corresponds(label,field) {
  return labelNames(field.label).some(name => normal(label)===normal(name)) || labelConcept(label)===fieldConcept(field);
}

// Only read the form and result headings available in this page. Native field
// names are learned here and used to compare the submission with its response.
export function inspectForm(root,fields,values,question,method) {
  const form = root.querySelector('form');
  const controls = [...form.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(visible);
  const headings = [...root.querySelectorAll('th')].map(el => el.textContent.trim());
  let buttons = [...form.querySelectorAll('button,input[type=submit]')].filter(el => visible(el) && isQueryAction(el));
  const savedButtons = method && buttons.filter(el => normal(accessName(el))===normal(method.action));
  if (savedButtons?.length===1) buttons=savedButtons;
  const mappings = [], problems = [];
  if (buttons.length !== 1) problems.push({reason:'button'});
  if (/余票|有票|二等座|一等座|available seats|second class|availability/i.test(question) && !headings.some(h => labelConcept(h)==='availability')) {
    problems.push({reason:'inventory'});
  }
  const used = new Set();
  for (const field of fields) {
    const value = values[field.key];
    if (value === undefined) { mappings.push({field,mode:'omitted'}); continue; }
    let candidates = controls.filter(el => corresponds(accessName(el),field));
    let mode = 'native', nativeValue = value;
    const matchedColumns = headings.filter(h => corresponds(h,field));
    if (matchedColumns.length>1) { problems.push({field,reason:'ambiguous'}); continue; }
    const column = matchedColumns[0];
    const concept = fieldConcept(field);
    if (!candidates.length && ['origin','destination'].includes(concept) && column && stationCities[value]) {
      candidates = controls.filter(el => labelConcept(accessName(el))===concept+'City');
      if (candidates.length) { mode='projected'; nativeValue=stationCities[value]; }
    }
    const hint = method?.mappings.find(m => m.key===field.key);
    if (mode==='projected' && candidates.length===1 && used.has(candidates[0]) && column) {
      mappings.push({field,value,column,mode:'result'}); continue;
    }
    const saved = hint && candidates.filter(el => normal(accessName(el))===normal(hint.label) && hint.mode===mode);
    if (saved?.length===1) candidates=saved;
    if (!candidates.length && column) { mappings.push({field,value,column,mode:'result',reused:hint?.label===column}); continue; }
    if (candidates.length !== 1 || used.has(candidates[0])) { problems.push({field,reason:candidates.length?'ambiguous':'unmapped'}); continue; }
    const element = candidates[0]; used.add(element);
    const label = accessName(element);
    const role = element.tagName === 'SELECT' ? 'combobox' : element.getAttribute('role')==='combobox' ? 'autocomplete' : element.type || 'text';
    if (!['combobox','autocomplete','text','search','date','number','textarea'].includes(role)) { problems.push({field,reason:'unmapped'}); continue; }
    let raw = nativeValue;
    if (role==='combobox') {
      const options = [...element.options].filter(o => !o.disabled && o.value && [o.value,o.textContent].some(v => normal(canonical(v))===normal(canonical(nativeValue))));
      if (options.length!==1) { problems.push({field,reason:'option'}); continue; }
      raw = options[0].value;
    }
    mappings.push({field,value,mode,label,role,raw,name:element.name,column,element,reused:saved?.length===1});
  }
  if (controls.some(el => el.required && !used.has(el))) problems.push({reason:'siteRequired'});
  return {form,button:buttons[0],action:buttons[0] && accessName(buttons[0]),mappings,problems,headings};
}

export function fillForm(plan) {
  plan.form.reset();
  for (const mapping of plan.mappings.filter(m => m.element)) {
    const el = mapping.element;
    if (!el.isConnected || !visible(el) || accessName(el)!==mapping.label) return false;
    el.value = mapping.raw;
    el.dispatchEvent(new Event('input',{bubbles:true}));
    if (mapping.role==='autocomplete') {
      const list = el.ownerDocument.getElementById(el.getAttribute('aria-controls'));
      const matches = list && [...list.querySelectorAll('[role=option]')].filter(option =>
        visible(option) && normal(canonical(accessName(option)))===normal(canonical(mapping.value)));
      if (matches?.length!==1) return false;
      mapping.selectedOption = matches[0].textContent.trim();
      matches[0].click();
      if (normal(canonical(el.value))!==normal(canonical(mapping.value))) return false;
      mapping.raw = el.value;
    }
    el.dispatchEvent(new Event('change',{bubbles:true}));
    if (el.value!==mapping.raw || !el.checkValidity()) return false;
  }
  plan.expectedParams = Object.fromEntries(new FormData(plan.form));
  return true;
}

export function readResult(root) {
  const region = root.querySelector('[data-query-output]');
  const echo = Object.fromEntries([...region.querySelectorAll('[data-echo-name]')].map(el => [el.dataset.echoName,el.dataset.echoValue]));
  const headings = [...region.querySelectorAll('th')].map(el => el.textContent.trim());
  const rows = [...region.querySelectorAll('tbody tr')].map(tr =>
    Object.fromEntries([...tr.cells].map((td,i) => [headings[i],td.textContent.trim()])));
  return {request:region.dataset.request,response:region.dataset.response,version:Number(region.dataset.version),
    echo,rows,complete:region.dataset.complete==='true',empty:!!region.querySelector('[data-explicit-empty]')};
}

export function submitForm(root,plan) {
  if (!plan.button?.isConnected || !visible(plan.button) || accessName(plan.button)!==plan.action) return null;
  const baseline = readResult(root);
  let sent;
  const observe = event => { sent = event.detail; };
  plan.form.addEventListener('trial-site-submit',observe);
  try { plan.button.click(); } finally { plan.form.removeEventListener('trial-site-submit',observe); }
  return sent && {...sent,baselineVersion:baseline.version,previousRequest:baseline.request,previousResponse:baseline.response};
}

export function verifyResult(plan,sent,result) {
  const fresh = !!sent?.request && sent.request!==sent.previousRequest && sent.request===result.request && !!result.response &&
    sent.previousResponse!==result.response && result.version>sent.baselineVersion;
  const native = plan.mappings.filter(m => m.name);
  const echoes = native.map(m => ({label:m.label,expected:m.raw,sent:sent?.params[m.name],returned:result.echo[m.name]}));
  const expectedParams = plan.expectedParams || {};
  const keys = new Set([...Object.keys(expectedParams),...Object.keys(sent?.params || {}),...Object.keys(result.echo)]);
  for (const key of keys) {
    if (!native.some(m=>m.name===key) && (expectedParams[key] || sent?.params[key] || result.echo[key])) {
      echoes.push({label:key,expected:expectedParams[key] || '',sent:sent?.params[key],returned:result.echo[key]});
    }
  }
  const matched = echoes.every(item => item.expected===item.sent && item.sent===item.returned) &&
    [...keys].every(key => (expectedParams[key] ?? '')===(sent?.params[key] ?? '') &&
      (sent?.params[key] ?? '')===(result.echo[key] ?? ''));
  const material = result.complete && (result.rows.length ? !result.empty : result.empty);
  const relevant = plan.mappings.filter(m => m.mode!=='omitted' && m.column);
  function rowMatches(mapping,row) {
    const actual = normal(canonical(row[mapping.column])), requested = normal(canonical(mapping.value));
    const partialName = fieldConcept(mapping.field)==='station' && !Object.hasOwn(stationCities,canonical(mapping.value));
    return partialName ? actual.includes(requested) : actual===requested;
  }
  const consistent = result.rows.every(row => relevant.every(m => row[m.column] && (m.mode!=='native' || rowMatches(m,row))));
  const rows = result.rows.filter(row => relevant.every(m => rowMatches(m,row)));
  const checks = {fresh,matched,material:!!material && consistent};
  const reason = !fresh ? 'stale' : !matched ? 'mismatch' : !checks.material ? 'material' : rows.length ? 'verified' : 'empty';
  const accepted = reason==='verified' || reason==='empty';
  return {accepted,reason,checks,echoes,rawCount:result.rows.length,rows:accepted ? rows : []};
}
