// Historical records can contain both the application form (an object) and the
// tool protocol form (key/value entries). Keep the recorded order and values.
export type TraceObject = Record<string, unknown>;
export const isObject = (value: unknown): value is TraceObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);
export const object = (value: unknown): TraceObject => isObject(value) ? value : {};
export const rows = (value: unknown): TraceObject[] => Array.isArray(value) ? value.filter(isObject) : [];
export const str = (value: unknown): string => typeof value === "string" ? value : "";
export const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export function pairs(value: unknown): [string, unknown][] {
  if (Array.isArray(value)) {
    return rows(value).filter(row => typeof row.key === "string" && Object.hasOwn(row, "value"))
      .map(row => [String(row.key), row.value]);
  }
  return Object.entries(object(value));
}

export function recordedNode(observation: unknown, ref: unknown) {
  if (typeof ref !== "string" || !ref) return;
  const { controls, results } = object(observation);
  return rows(controls).find(node => node.ref === ref) ?? rows(results).find(node => node.ref === ref);
}

export function nodeName(node: TraceObject | undefined): string {
  return node ? str(node.label) || str(node.text) || str(node.placeholder) || str(node.name) : "";
}

export function readJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
}

export function exchangeInput(wire: unknown) {
  const messages = rows(object(wire).messages);
  const user = messages.filter(message => message.role === "user").at(-1);
  return readJson(user?.content);
}

export type ExchangeResult = {
  kind: "result" | "missing" | "invalid" | "truncated" | "refused";
  value?: unknown;
};

export function exchangeOutput(wire: unknown, task: string, requiresTool = false): ExchangeResult {
  if (wire == null) return { kind: "missing" };
  const choices = rows(object(wire).choices);
  if (!choices.length) return { kind: "invalid" };
  const choice = choices[0], message = object(choice.message);
  if (choice.finish_reason === "length") return { kind: "truncated" };
  if (message.refusal || choice.finish_reason === "content_filter") return { kind: "refused" };
  if (choices.length !== 1) return { kind: "invalid" };
  if (message.tool_calls != null) {
    if (!Array.isArray(message.tool_calls) || message.tool_calls.length !== 1) return { kind: "invalid" };
    const call = object(message.tool_calls[0]);
    if (call.type !== "function") return { kind: "invalid" };
    const fn = object(call.function);
    if (!str(fn.name) || (task && fn.name !== "oas_" + task)) return { kind: "invalid" };
    const args = readJson(fn.arguments);
    return isObject(args) && Object.hasOwn(args, "result")
      ? { kind: "result", value: args.result } : { kind: "invalid" };
  }
  // Older model endpoints returned their answer as assistant text.
  if (requiresTool) return { kind: "invalid" };
  if (typeof message.content === "string" && message.content.trim())
    return { kind: "result", value: readJson(message.content) };
  return { kind: "missing" };
}

export function planPages(input: unknown, output: unknown) {
  const candidates = rows(object(input).pages);
  const decisions = rows(object(output).pages);
  const pages = candidates.map(page => ({
    page, decision: decisions.find(item => typeof page.id === "string" && item.page_id === page.id),
  }));
  for (const decision of decisions) {
    if (!pages.some(item => item.decision === decision))
      pages.push({ page: {}, decision });
  }
  return pages;
}
