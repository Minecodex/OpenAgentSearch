import type { Entity } from "./api";

export const stageGroupKey = (stage: string) =>
  stage === "source" || stage === "extract" || stage === "site_query" ? "materials" : stage;

export function executionGroups(spans: Entity[]) {
  const groups = new Map<string, Entity[]>();
  for (const span of spans) {
    const key = stageGroupKey(span.stage);
    if (groups.has(key)) groups.get(key)!.push(span);
    else groups.set(key, [span]);
  }
  return groups;
}

export type MaterialPage = {
  id: string;
  aliases?: string[];
  root?: Entity;
  candidate?: Entity;
  attempts: Entity[];
  title: string;
  url: string;
  status: string;
  duration: number;
  site?: {
    callIds: ReadonlySet<string>;
    fields?: unknown;
    parameters?: Entity;
    constraints?: Entity;
    verified?: boolean;
    submissionFields?: Entity[];
    reason?: string;
    replay: Entity[];
    historical?: HistoricalSiteMaterial;
  };
};

export type HistoricalSiteMaterial = {
  kind: "webpage";
  state: "complete";
  media_type: "text/plain" | "text/markdown";
  text: string;
};

type SiteHistory = {operation?: string; response?: Entity; evidence?: Entity};

export const isSnippetMaterial = (kind: string | undefined) =>
  kind === "snippet" || kind === "search_snippet";

export function isSiteSourceProjection(material: Entity, sourceId: string | undefined) {
  return !!sourceId && material.kind === "webpage" && material.source_id === sourceId &&
    (material.material_role === "source_projection" || material.material_role === undefined);
}

export function isSiteResultMaterial(material: Entity) {
  return material.kind === "webpage" && (material.material_role === "site_result" ||
    (material.material_role === undefined && !material.source_id));
}

const object = (value: unknown): value is Entity =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const rows = (value: unknown): Entity[] => Array.isArray(value) ? value.filter(object) : [];
const nonblank = (value: unknown): value is string => typeof value === "string" && !!value.trim();

export function savedSiteSourceText(materials: Entity[], candidate: Entity, evidence?: Entity) {
  if (!nonblank(candidate.source_id)) return;
  const matching = materials.filter(material => material.source_id === candidate.source_id &&
    material.kind === "webpage" && nonblank(material.text));
  const projection = matching.find(material => material.material_role === "source_projection");
  if (projection) return projection.text as string;
  const exactSegments = evidence && retainedSnippetText(candidate, evidence);
  if (exactSegments) return exactSegments;
  for (const material of matching) {
    const savedLength = material.lengths?.text?.retained;
    const length = candidate.lengths?.text?.retained ?? savedLength;
    const text = Array.from(material.text) as string[];
    if (!Number.isSafeInteger(length) || length <= 0 ||
        (savedLength !== undefined && savedLength !== length)) continue;
    if (material.material_role === "site_result" && text.length === length) return text.join("");
    // Old replay records stored the unbounded source text alongside retained counts.
    if (material.material_role === undefined && text.length >= length &&
        (material.lengths?.text?.original ?? text.length) === text.length) {
      return text.slice(0, length).join("");
    }
  }
}

export function retainedSnippetText(candidate: Entity, evidence: Entity) {
  const retained = candidate.lengths?.text?.retained;
  if (!nonblank(candidate.source_id) || !Number.isSafeInteger(retained) || retained <= 0) return;
  const segments = rows(evidence.segments).filter(segment => segment.source_id === candidate.source_id)
    .sort((left, right) => left.start_char - right.start_char);
  let end = 0, text = "";
  for (const segment of segments) {
    const part = segment.text_preview;
    if (segment.start_char !== end || typeof part !== "string" ||
        segment.end_char !== end + Array.from(part).length) return;
    end = segment.end_char;
    text += part;
  }
  return end === retained ? text : undefined;
}

function savedTrialQueries(response?: Entity, evidence?: Entity) {
  const data = response?.data;
  const receipt = rows(data?.queries);
  if (receipt.length) return receipt;
  const historical = rows(evidence?.sites).flatMap(row => rows(row.trial_queries));
  if (historical.length) return historical;
  return object(data?.result) ? [data] : [];
}

function verifiedResult(query?: Entity): Entity | undefined {
  const result = query?.result;
  const assessedNode = query?.node?.contract_valid === true && query.node.business_validation === "platform_model" &&
    result?.validation?.business === "platform_model" && result.answer?.supported === true;
  return query?.verified === true && (result?.verified === true || assessedNode) && !query.error && !result?.code
    ? result : undefined;
}

export function savedTrialPreview(response?: Entity) {
  const results = savedTrialQueries(response).flatMap(query => verifiedResult(query) || []);
  const result = results.find(result => result.empty !== true && nonblank(result.body)) ||
    results.find(result => result.empty === true && nonblank(result.body));
  return (nonblank(result?.answer?.answer) ? result.answer.answer : result?.body) as string | undefined;
}

function normalized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalized);
  if (object(value)) {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalized(value[key])]));
  }
  return value;
}

const same = (left: unknown, right: unknown) =>
  JSON.stringify(normalized(left)) === JSON.stringify(normalized(right));
const scopeKeys = ["account_id", "account_project_id", "credential_version", "page_version", "page_project_id"];

function compatible(input: Entity, query: Entity) {
  return ["page_id", "parameters", "constraints", ...scopeKeys].every(key =>
    input[key] === undefined || query[key] === undefined || same(input[key], query[key]));
}

function parameterMatch(input: Entity, query: Entity) {
  return nonblank(input.page_id) && input.page_id === query.page_id &&
    object(input.parameters) && object(query.parameters) && compatible(input, query);
}

function siteMaterialPages(spans: Entity[], calls: Entity[], details: Entity[], history: SiteHistory): MaterialPage[] {
  const siteSpans = spans.filter(span => span.stage === "site_query");
  if (!siteSpans.length) return [];
  const notes = rows(history.evidence?.sites);
  const queries = ["site_trial", "site_repair"].includes(history.operation || "") ? savedTrialQueries(history.response, history.evidence) :
    notes.filter(row => row.page_id && (row.status === "complete" || row.status === "error")).map(row => ({
      ...row, ...(object(row.result) ? row.result : {verified: false}),
    }));
  const access = rows(history.evidence?.site_access ?? history.response?.data?._access);
  const bySpan = new Map(details.map(detail => [detail.span?.span_id, detail]));
  const targets = siteSpans.map(span => {
    const detail = bySpan.get(span.span_id);
    const input = detail?.input || span.input || {};
    const related = calls.filter(call => call.span_id === span.span_id);
    const callIds = new Set([detail?.diagnostics?.call_id, input.call_id, ...related.map(call => call.call_id)].filter(nonblank));
    const explicit = queries.filter(query => nonblank(query.call_id) && callIds.has(query.call_id));
    return {span, detail, input, related, callIds, explicit};
  });
  return targets.map(target => {
    const {span, detail, input, related, callIds, explicit} = target;
    let saved = explicit.length === 1 && compatible(input, explicit[0]) &&
      targets.every(other => other === target || !other.callIds.has(explicit[0].call_id)) ? explicit[0] : undefined;
    if (!explicit.length && nonblank(input.page_id) && object(input.parameters)) {
      const pageAccess = access.filter(row => row.page_id === input.page_id);
      const scopes = new Set(pageAccess.filter(row => compatible(input, row))
        .map(row => JSON.stringify(scopeKeys.map(key => row[key]))));
      const matches = queries.filter(query => parameterMatch(input, query) && (!nonblank(query.call_id) ||
        (!callIds.size && targets.every(other => !other.callIds.has(query.call_id)))));
      if (scopes.size === (pageAccess.length ? 1 : 0) && matches.length === 1 && targets.every(other => other === target ||
        other.explicit.length === 1 || (nonblank(other.input.page_id) &&
          (!compatible(other.input, matches[0]) || other.input.page_id !== input.page_id)) ||
        other.span.status === "error" || other.span.status === "cancelled")) {
        saved = matches[0];
      }
    }
    const result = verifiedResult(saved);
    const replay = [...new Map<string, Entity>(rows(detail?.replay)
      .filter(material => isSiteResultMaterial(material) && nonblank(material.material_id) &&
        (!callIds.size || callIds.has(material.call_id)))
      .map(material => [material.material_id, material])).values()];
    const pageId = input.page_id || detail?.output?.page_id || saved?.page_id;
    const note = pageId ? notes.find(note => note.page_id === pageId && nonblank(note.title)) : undefined;
    const historical = !replay.length && ["success", "partial", "empty"].includes(span.status) &&
      nonblank(result?.body) && ["text/plain", "text/markdown"].includes(result.media_type)
      ? {kind: "webpage" as const, state: "complete" as const, media_type: result.media_type, text: result.body}
      : undefined;
    const archive = replay[0];
    const url = [archive?.final_url, archive?.url, detail?.output?.url, result?.final_url, result?.url, input.url,
      related[0]?.input_preview].find(nonblank) || "";
    const title = [archive?.title, detail?.output?.title, result?.title, input.title, input.page_title, note?.title, url].find(nonblank) || "";
    const empty = result?.empty === true || (detail?.output?.verified === true && detail.output.empty === true);
    return {
      id: span.span_id, root: span, attempts: [], title, url,
      status: empty && span.status === "success" ? "empty" : span.status,
      duration: span.duration_ms ?? 0,
      site: {
        callIds,
        parameters: input.parameters || saved?.parameters,
        constraints: input.constraints || saved?.constraints,
        verified: typeof detail?.output?.verified === "boolean" ? detail.output.verified :
          result ? true : saved?.verified === false ? false : undefined,
        submissionFields: rows(result?.submission?.submitted_fields),
        reason: [detail?.output?.error, saved?.error?.message, saved?.error, related[0]?.error_code].find(nonblank),
        fields:input.fields, replay, historical,
      },
    };
  });
}

export function materialPages(spans: Entity[], calls: Entity[], candidates: Entity[], details: Entity[] = [], history: SiteHistory = {}) {
  const roots = spans.filter(span => span.stage === "source");
  const pages: MaterialPage[] = [];
  const full = (span: Entity) => ({...span, input: details.find(d => d.span?.span_id === span.span_id)?.input || span.input});
  const create = (root: Entity | undefined, attempts: Entity[]) => {
    const sample = full(root || attempts[0]);
    const candidate = stageCandidate(sample, calls, candidates, spans);
    const call = calls.find(call => attempts.some(span => span.span_id === call.span_id));
    const url = candidate?.url || sample.input?.url || call?.input_preview || "";
    const start = Math.min(...attempts.map(s => s.start_offset_ms || 0));
    const end = Math.max(...attempts.map(s => (s.start_offset_ms || 0) + (s.duration_ms || 0)));
    return {id: root?.span_id || attempts[0].span_id, root, attempts, candidate, url,
      title: candidate?.title || url,
      status: root?.status || groupStatus(attempts),
      duration: root?.duration_ms ?? Math.max(0, end - start)};
  };
  for (const root of roots) pages.push(create(root, spans.filter(s => s.stage === "extract" && s.parent_id === root.span_id)));
  const orphans = new Map<string, Entity[]>();
  for (const span of spans.filter(s => s.stage === "extract" && !roots.some(root => root.span_id === s.parent_id))) {
    const candidate = stageCandidate(full(span), calls, candidates, spans);
    const call = calls.find(call => call.span_id === span.span_id);
    const key = candidate?.candidate_id || full(span).input?.url || call?.input_preview || span.span_id;
    if (orphans.has(key)) orphans.get(key)!.push(span);
    else orphans.set(key, [span]);
  }
  for (const attempts of orphans.values()) pages.push(create(undefined, attempts));
  const sitePages = siteMaterialPages(spans, calls, details, history);
  const siteByCall = new Map<string, MaterialPage | null>();
  for (const site of sitePages) {
    for (const callId of site.site!.callIds) siteByCall.set(callId, siteByCall.has(callId) ? null : site);
  }
  const distinct = pages.filter(page => {
    if (!page.root || page.attempts.length || !siteByCall.size) return true;
    const input = full(page.root).input || {};
    const candidate = candidates.find(candidate =>
      (input.candidate_id && candidate.candidate_id === input.candidate_id) ||
      (input.source_id && candidate.source_id === input.source_id));
    if (candidate?.material !== "inline_body") return true;
    const hits = rows(candidate.hits);
    const owner = siteByCall.get(hits[0]?.call_id);
    if (!owner || !hits.every(hit => siteByCall.get(hit.call_id) === owner)) return true;
    // This source projects the same verified call into synthesis. Keep its link to the query.
    (owner.aliases ??= []).push(page.id);
    return false;
  });
  return [...distinct, ...sitePages];
}

export function linkedMaterialPage(pages: MaterialPage[], spanId: string) {
  return pages.find(page => page.id === spanId || page.aliases?.includes(spanId) ||
    page.attempts.some(span => span.span_id === spanId));
}

export function preferredMaterialSpan(page: MaterialPage) {
  return page.attempts.find(span => span.status === "success") || page.attempts[0] || page.root!;
}

export function rankedCandidates(candidates: Entity[]) {
  return [...candidates].sort((a, b) =>
    Number(!!b.selected) - Number(!!a.selected) || (b.score ?? -1) - (a.score ?? -1));
}

export function groupStatus(spans: Entity[]) {
  const states = spans.map(span => span.status);
  if (states.includes("running")) return "running";
  if (states.includes("partial")) return "partial";
  const completed = states.some(state => state === "success" || state === "empty");
  if (states.some(state => state === "error" || state === "cancelled")) {
    return completed ? "partial" : states.includes("error") ? "error" : "cancelled";
  }
  return states.every(state => state === "empty") ? "empty" : completed ? "success" : "unknown";
}

export function preferredStage(spans: Entity[]) {
  return (spans[0]?.stage === "extract" && spans.find(span => span.status === "success")) || spans[0];
}

export function stageCandidate(span: Entity, calls: Entity[], candidates: Entity[], allSpans: Entity[] = []) {
  const id = span.span_id || span.span?.span_id;
  const relatedIds = new Set([id, ...allSpans.filter(item => item.parent_id === id).map(item => item.span_id)]);
  const related = calls.filter(call => relatedIds.has(call.span_id));
  const input = span.input || {};
  const identified = candidates.find(candidate =>
    (input.candidate_id && candidate.candidate_id === input.candidate_id)
    || (input.source_id && candidate.source_id === input.source_id));
  return identified || candidates.find(candidate =>
    related.some(call => candidate.candidate_id === call.candidate_id
      || (candidate.source_id && candidate.source_id === call.source_id)
      || candidate.reader_call_ids?.includes(call.call_id))) ||
    candidates.find(candidate => input.url && candidate.url?.split("#")[0] === input.url.split("#")[0]);
}
