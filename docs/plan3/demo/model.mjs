import { checkedFields, definitionKey, schemas, upgradeFields } from './fields.mjs';
import { countryCodes } from './countries.mjs';
// Target-site sign-in fixtures. Trial forms are defined separately from their observer.
export const projects = { research: ['研究项目', 'Research project'], purchasing: ['采购项目', 'Purchasing project'] };
export const methods = {
  qr: ['扫码登录', 'QR code'], sms: ['短信登录', 'SMS code'],
  password: ['账号密码', 'Password'], sso: ['机构 SSO', 'Organization SSO'],
};
export const sites = {
  library: {
    name: ['标准资料馆', 'Standards Library'], url: 'https://standards.example/library',
    methods: ['qr', 'sms', 'password', 'sso'],
    resource: ['机构标准全文', 'Institutional standards'],
    records: [
      ['OAS-17', '检索结果质量评估', 'Search result quality assessment'],
      ['OAS-24', '索引更新规范', 'Index update specification'],
    ],
  },
  rail: {
    name: ['铁路信息台', 'Rail Information'], url: 'https://rail.example/timetable',
    methods: ['sms'], resource: ['机构班次查询', 'Member timetable'],
    records: [['D017', '上海虹桥 → 杭州东', 'Shanghai Hongqiao → Hangzhou East']],
  },
  institute: {
    name: ['机构服务台', 'Institute Portal'], url: 'https://institute.example/catalog',
    methods: ['sso'], resource: ['机构成员目录', 'Organization directory'],
    records: [['REF-04', '机构数据目录', 'Institutional data directory']],
  },
  weather: {
    name: ['公共气象台', 'Public Weather'], url: 'https://weather.example/forecast',
    methods: [],
  },
  custom: {
    name: ['自定义站点', 'Custom site'], methods: ['password', 'qr', 'sms', 'sso'],
    resource: ['受保护样例正文', 'Protected sample text'],
    records: [['DEMO', '站点样例正文', 'Site sample text']],
  },
};

export function entryUrl(input, protectedPage) {
  try {
    const url = new URL(input.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (protectedPage && url.protocol !== 'https:') return null;
    return url;
  } catch { return null; }
}

export function localName(value, t) {
  return Array.isArray(value) ? t(...value) : value || '';
}

export function targetFor(project, categoryId, page, account) {
  const url = entryUrl(page.url, page.protected);
  if (!url) return null;
  const site = Object.keys(sites).find(key => sites[key].url && new URL(sites[key].url).origin === url.origin &&
    (!page.protected || sites[key].methods.length)) || 'custom';
  return {
    site, project, categoryId, pageId: page.id, name: page.name, url: url.href, origin: url.origin,
    account: account?.id, version: account?.version, key: JSON.stringify([project, url.origin, account?.id]),
  };
}

export function observeControls(labels) {
  const candidates = new Set();
  const allText = labels.join(' ');
  for (const text of labels) {
    if (/扫码|二维码|qr code/i.test(text)) candidates.add('qr');
    if (/短信|sms|text message/i.test(text)) candidates.add('sms');
    if (/密码|password/i.test(text)) candidates.add('password');
    if (/机构登录|单点|sso|single sign.on/i.test(text)) candidates.add('sso');
  }
  if (/手机号|phone number/i.test(allText) && /发送验证码|send code/i.test(allText)) candidates.add('sms');
  return [...candidates];
}

export function loginIndex(labels) {
  const matches = labels.flatMap((text, index) => /^(登录|登陆|立即登录|sign in|log in)$/i.test(text.trim()) ? [index] : []);
  return matches.length === 1 ? matches[0] : -1;
}

const sampleCategories = [
  ['tickets', ['火车余票', 'Train tickets'], ['按行程查询车次和余票。', 'Find departures and available seats for a journey.'], schemas.tickets, [
    ['rail', sites.rail.name, sites.rail.url, true, 'team'],
    ['schedule', ['公开时刻表', 'Public timetable'], 'https://rail.example/schedules', false, ''],
    ['city-tickets', ['城市票务查询', 'City ticket search'], 'https://tickets.example/offers', false, ''],
  ]],
  ['standards', ['标准检索', 'Standards'], ['查找机构订阅的标准和全文。', 'Find standards and full text covered by the organization.'], schemas.standards, [
    ['library', sites.library.name, sites.library.url, true, 'team'],
    ['institute', sites.institute.name, sites.institute.url, true, 'institution'],
  ]],
  ['weather', ['天气预报', 'Weather'], ['按地点和日期查询预报。', 'Look up a forecast by place and date.'], schemas.weather, [
    ['weather', sites.weather.name, sites.weather.url, false, ''],
  ]],
  ['stations', ['车站查询','Station lookup'], ['按站名或车站代码查找站点。','Find a station by name or code.'], schemas.stations, [
    ['station-directory',['铁路车站目录','Rail station directory'],'https://rail.example/stations',false,''],
  ]],
];

export function seedProject(secret) {
  return {
    categories: sampleCategories.map(([id, name, description, fields, pages]) => ({
      id, name, description,
      pages: pages.map(([pageId, name, url, isProtected, account]) => ({
        id:pageId,name,url,protected:isProtected,account,country:'CN',
        fields:structuredClone(pageId==='city-tickets' ? schemas.cityTickets : pageId==='schedule' ? fields.slice(0,3) : fields),
      })),
    })),
    accounts: [
      { id: 'team', name: ['研究组账号', 'Research team'], username: 'team@example.test', secret, version: 1, enabled: true },
      { id: 'institution', name: ['机构扫码账号', 'Institution account'], username: '', secret: null, version: 1, enabled: true },
    ],
    sessions: {}, issues: {},
  };
}

export function catalogNeedsUpgrade(catalog) {
  return catalog.trialSchema !== 2 || Object.values(catalog.projects).some(project => Object.hasOwn(project, 'inbox'));
}

export function upgradeCatalog(catalog) {
  if (!catalogNeedsUpgrade(catalog)) return catalog;
  for (const project of Object.values(catalog.projects)) {
    delete project.inbox;
    for (const category of project.categories) {
      const oldFields=upgradeFields(category.fields,category.id);
      for (const page of category.pages) {
        if (!Array.isArray(page.fields)) {
          page.fields=structuredClone(oldFields);
          delete page.trialMethod;
        }
        page.country ||= '';
      }
      delete category.fields;
    }
  }
  catalog.trialSchema = 2;
  catalog.revision++;
  return catalog;
}

export function pageStatus(project, category, page, data, now = Date.now()) {
  if (!page.protected) return 'public';
  const account = data.accounts.find(item => item.id === page.account);
  if (!account) return 'missing';
  const target = targetFor(project, category.id, page, account);
  const session = data.sessions[target.key];
  if (!session) return 'missing';
  return account.enabled && session.version === account.version && session.until > now ? 'valid' : 'expired';
}

function requiredName(value) {
  if (!(Array.isArray(value) ? value[0] : value)?.trim()) throw Error('name');
}
function sameName(left, right) {
  const normalize = value => [value].flat().map(text => text.trim().toLocaleLowerCase());
  const existing = normalize(right);
  return normalize(left).some(name => existing.includes(name));
}
function categoryOf(data, id) {
  const category = data.categories.find(item => item.id === id);
  if (!category) throw Error('changed');
  return category;
}

export function revision(item) { return item ? item.revision || 1 : 0; }
function nextRevision(current, expected) {
  if (expected !== undefined && expected !== revision(current)) throw Error('changed');
  return revision(current) + 1;
}

// Mutations receive a private draft inside the repository's write transaction.
export function writeCategory(data, value, expected) {
  requiredName(value.name);
  if (data.categories.some(item => item.id !== value.id && sameName(item.name, value.name))) throw Error('duplicateName');
  const current = data.categories.find(item => item.id === value.id);
  const next = { id:value.id,name:value.name,description:value.description || '', revision:nextRevision(current,expected) };
  if (current) Object.assign(current, next);
  else data.categories.push({ ...next, pages: [] });
}

export function saveTrialMethod(data, project, categoryId, pageId, proposal, now = Date.now()) {
  const category = categoryOf(data,categoryId);
  const page = category.pages.find(item => item.id === pageId);
  if (!page || proposal.definition !== definitionKey(category,page) || !Number.isInteger(proposal.verifiedRows) || proposal.verifiedRows<1 ||
      !['valid','public'].includes(pageStatus(project,category,page,data,now))) throw Error('changed');
  const accountVersion = data.accounts.find(account => account.id === page.account)?.version;
  if (page.protected && accountVersion !== proposal.accountVersion) throw Error('changed');
  page.trialMethod = { ...proposal, checked:now };
}

export function writePage(data, categoryId, page, expected) {
  requiredName(page.name);
  const url = entryUrl(page.url, page.protected);
  if (!url) throw Error('url');
  const category = categoryOf(data, categoryId);
  const fields=checkedFields(page.fields || []);
  if (page.country && !countryCodes.includes(page.country)) throw Error('country');
  if (category.pages.some(item => item.id !== page.id && item.url === url.href)) throw Error('duplicateUrl');
  if (page.protected && page.account && !data.accounts.some(item => item.id === page.account)) throw Error('changed');
  const current = category.pages.find(item => item.id === page.id);
  const next = { ...page, fields,country:page.country || '',url: url.href, account: page.protected ? page.account : '', revision: nextRevision(current,expected) };
  if (current) {
    if (current.url !== next.url || current.account !== next.account || current.protected !== next.protected) delete data.issues[page.id];
    Object.assign(current, next);
  } else category.pages.push(next);
}

export function addAnalyzedPage(data, proposal, destination) {
  const draft=structuredClone(data);
  let categoryId=destination.id;
  if (destination.create) {
    categoryId=destination.categoryId;
    writeCategory(draft,{id:categoryId,name:destination.name,description:destination.description},0);
  } else if (destination.revision!==revision(categoryOf(draft,categoryId))) throw Error('changed');
  writePage(draft,categoryId,proposal,0);
  data.categories=draft.categories;
  return categoryId;
}

export function removePage(data, categoryId, pageId, expected) {
  const category = categoryOf(data, categoryId);
  nextRevision(category.pages.find(item => item.id === pageId),expected);
  category.pages = category.pages.filter(item => item.id !== pageId);
  delete data.issues[pageId];
}

export function writeAccount(data, value, secretChange, expected) {
  requiredName(value.name);
  if (data.accounts.some(item => item.id !== value.id && sameName(item.name, value.name))) throw Error('duplicateName');
  const current = data.accounts.find(item => item.id === value.id);
  const secret = secretChange === undefined ? current?.secret ?? null : secretChange;
  if (secret && !value.username.trim()) throw Error('username');
  const credentialsChanged = current && (secretChange !== undefined || current.username !== value.username || current.enabled !== value.enabled);
  const next = { ...value, secret, revision:nextRevision(current,expected), version: (current?.version || 1) + (credentialsChanged ? 1 : 0) };
  if (current) Object.assign(current, next);
  else data.accounts.push(next);
}

export function verifyBinding(data, target, now = Date.now(), reuse = false) {
  const category = categoryOf(data, target.categoryId);
  const page = category.pages.find(item => item.id === target.pageId);
  const account = data.accounts.find(item => item.id === target.account);
  if (!page?.protected || page.url !== target.url || page.account !== target.account ||
    !account?.enabled || account.version !== target.version) throw Error('changed');
  const previous = data.sessions[target.key];
  if (reuse && (!previous || previous.version !== account.version || previous.until <= now)) throw Error('expired');
  data.sessions[target.key] = { version: account.version, checked: now, until: reuse ? previous.until : now + 30 * 60 * 1000 };
  delete data.issues[page.id];
}

export function accountUses(data, id) {
  return data.categories.flatMap(category => category.pages.filter(page => page.protected && page.account === id)
    .map(page => ({ category, page })));
}

export function playgroundUrl(location) {
  const override = new URLSearchParams(location.search).get('console');
  if (override) {
    const base = entryUrl(override, false);
    if (base) return base.origin + '/playground';
  }
  return /^https?:$/.test(location.protocol) ? location.origin + '/playground' : 'http://localhost:8080/playground';
}
