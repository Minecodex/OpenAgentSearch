# OAS query-node browser SDK v2

The uploaded file is a single CommonJS-style module. The host supplies `ctx.page`
and the JSON input. No imports, Node globals, direct HTTP, filesystem or model API
are available. Normal JavaScript, Date/Intl, URL/URLSearchParams and pure encoding
helpers atob/btoa/TextEncoder/TextDecoder are available.

Every page operation is asynchronous and must be awaited.

| Method | Meaning |
| --- | --- |
| `goto(url)` | Navigate to a permitted public page |
| `inspect(target?)` | Observe controls, their live values, page title/text and regions |
| `read(target)` | Read visible source material: selector, text, HTML, MD, table rows and links |
| `fill(target, value)` | Pointer-click, clear and type; returns actual value |
| `type(target, value)` | Type without a pointer click or clearing |
| `press(target, key)` | Enter, Tab, Escape, arrows, Backspace, Delete, Home, End or Control+A |
| `click(target)` | Click an actual current element |
| `submit(target)` | Click a submit control; Enter for a text input |
| `select(target, option)` | Select a native select option |
| `waitFor(target, {text?,timeout_ms?})` | Wait for a visible match; text may match an input's value |
| `wait(ms)` | Short explicit UI wait, subject to the task deadline |
| `url()` | Read the current URL |
| `resolveOption(field, candidates, {search_text?,attempted_searches?}?)` | Host reads real candidate elements and resolves the declared input, preserving original constraints; returns selected/ambiguous/not_found, candidate, reason and optional refined search text |
| `searchOption(field, value, {input,candidates,timeout_ms?})` | Fill, await real candidates, resolve and recheck the input; at most three writes and three resolutions, including a search-term refinement or overwritten-input recovery |
| `waitUntil(asyncCheck, {timeout_ms?,interval_ms?})` | Poll a relevant state; returns its truthy value, bounded by the job deadline and operation limit |
| `waitForState({ready:target,empty:target,...}, options?)` | Wait for exactly one explicit visible state; simultaneous matches fail as ambiguous |

Target is a CSS string, or `{css?,label?,text?,role?,exact?}`. Matches must be
unique for actions. The role filter uses explicit DOM role attributes;
it does not implement a complete accessibility tree. Prefer actual observed
selectors and labels over invented generated IDs or deeply recorded positions.

`read(input).text` is body text, not a form value. Read a control's current value
from `inspect(...).controls`, including `checked` for live checkboxes and radio buttons. Standard CSS `:checked` can also be observed through inspect. A command returning successfully does not prove that
the UI has finished updating. Observe relevant state before the next action.

Text and Markdown retain the current accessible names of visible empty links
and image roles, including fare descriptions supplied by the website. Hidden,
private, password and file-upload nodes remain excluded. A query combobox may
move into an associated popup; select candidates from its current aria-controls
container and re-observe after the UI changes.

Return `{status:'ready',diagnostics:{...}}` after the current query is ready. Return
`{status:'error',error:{code,message}}` for a failure. `empty` and `requires_user`
are also defined. The host selects and collects the relevant current regions into documents with URL,
MD/text, capture time and generated identifiers. Diagnostics are optional JSON.

`unsupported` and `ambiguous` are explicit semantic outcomes; do not use them for loading failures or changed selectors. The read-only context also carries fields, original constraints, the frozen request reference_date and optional query_date. Use that date rather than recalculating today mid-request. Resolution returns a current observed element; use its selector immediately. Any change to document, candidate contents or input values during resolution invalidates it. No first-item, default-target or code-table fallback is performed. A refined search term only changes the next lookup; the host still matches candidates and final material against the original conditions.

Run the supplied client with Node.js 24 or later. The server provides the interpreter, Firefox and SDK.

```text
node run-node.mjs task.json node.js
```

This executes every natural-language sample_queries question and repeats the first. A third argument selects a question string or parameter-object JSON file for debugging; only a natural-language question exercises the complete chain. Every test creates a new browser job. Read planned parameters, actual documents, the final answer and citations before judging success. Failed runs keep their evidence.

The test process needs OAS_BASE_URL and an authenticated management session through OAS_ADMIN_COOKIE and OAS_CSRF_TOKEN. Alternatively provide OAS_ADMIN_USERNAME and OAS_ADMIN_PASSWORD in the process environment. The runner logs in and logs out its own session. The model and uploaded script receive no credential values. Keep these values out of source, task files, tool output and evidence.

The deployed SDK version is oas-browser-v2. The host checks syntax, SDK boundaries and input/output contracts, then owns collection and AI-supported condition checks. The author additionally reviews the actual complete chain in fresh sessions. Pure globals include URL, URLSearchParams, Intl.DateTimeFormat, atob/btoa and UTF-8 TextEncoder/TextDecoder. Page operations use the configured entry origin and allowed_origins; a needed public destination must be configured before use.


## Query readiness and platform collection

Return status ready after the current query result is stable. Do not return source_selectors or fixed result records. The platform owns final collection in the same live browser session, followed by condition checks and a sourced answer. Reading for control discovery and readiness checks remains available. Direct parameter debugging does not unlock activation; formal trials start from a natural-language question.

For manual lookup loops, pass at most three actual `attempted_searches` strings (including the current `search_text`) to `resolveOption`. Repeated next-query suggestions are rejected; an unchanged target may be searched using another evidenced native name, abbreviation or language form. `searchOption` records these attempts automatically, preserves the original input and constraints, and distinguishes a stable unresolved lookup with `lookup_exhausted` from an overwritten or stale widget.
