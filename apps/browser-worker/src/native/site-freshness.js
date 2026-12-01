// The pre-submit snapshot and observed references are document-scoped. Run
// this same comparison before asking for evidence and in its synchronous DOM
// turn, so a render racing the message cannot archive an unchanged result.
function oasSiteRequireFresh(args, rows) {
  if (!args.baseline) return;
  const observed = new Set(args.candidate_refs);
  const facts = new Set((args.facts || []).map(f => f.ref));
  const material = args.content_refs.filter(ref => !facts.has(ref));
  const selected = new Set(material.length ? material : args.content_refs);
  if (args.empty) selected.add(args.empty_ref);
  const previous = new Map(args.baseline.map(row => [row.ref, row]));
  const fresh = rows.filter(row => {
    const old = previous.get(row.ref);
    return observed.has(row.ref) && (!old || old.text !== row.text || old.epoch !== row.epoch);
  });
  if (!fresh.some(row => selected.has(row.ref)) || args.empty && !fresh.some(row => row.ref === args.empty_ref))
    throw Error('SITE_STALE_RESULT');
}
