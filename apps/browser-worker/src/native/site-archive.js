// Content script. Verification, the optional full read and the DOM snapshot run
// synchronously, so another SPA render cannot interleave these three reads.
function oasSiteVerifiedEvidence(args) {
  if (args.document_id !== oasDocument) throw Error('SITE_DOCUMENT_CHANGED');
  if (oasSiteAuthWall() || oasAuthQrChallenge() ||
    [...document.querySelectorAll('iframe[src*=captcha i],iframe[title*=captcha i],[aria-label*=人机验证]')].some(oasSiteVisible)) throw Error('ACCESS_DENIED');
  const evidence = oasSiteEvidence(args);
  if (args.baseline) {
    const refs = new Set([...args.content_refs, ...(args.empty ? [args.empty_ref] : [])]);
    oasSiteRequireFresh(args, [...refs].map(ref => {
      const node = oasSiteNodes.get(ref);
      const reading=oasSiteDisplay(node);
      return {ref, text: reading.text.trim().slice(0, 1800), epoch: reading.epoch};
    }));
  }
  if (evidence.mismatches.length) return evidence;
  if (args.read && args.full_read) Object.assign(evidence, oasSiteMessage('site_read_text', {}));
  if (args.archive) evidence._archive = oasSiteArchive(args.archive);
  return evidence;
}

const oasSiteArchiveSkip = 'script,style,noscript,template,base,meta,link,form,input,textarea,select,option,button,dialog,[role=dialog],[role=textbox],[data-private],[contenteditable]:not([contenteditable=false])';
const oasSiteArchiveGraphics = 'iframe,frame,object,embed,canvas,video,audio,svg,math';
const oasSiteStaticTags = new Set('html head title body header footer main nav article section aside h1 h2 h3 h4 h5 h6 div span p br hr a img picture figure figcaption time address table thead tbody tfoot th tr td col colgroup caption ul ol li dl dt dd pre code blockquote b i strong em small sup sub mark del u s ruby rt rp details summary'.split(' '));
// Build both the archive and the ordinary HTML reader input from rendered
// nodes. Reading the first article drops sibling result cards and tables.
function oasCopyReadingTree(root, options) {
  const inert = document.implementation.createHTMLDocument('');
  const parent = inert.createDocumentFragment();
  const encoder = new TextEncoder();
  let visited = 0, bytes = 0;
  const stack = [{node:root, parent}];
  while (stack.length) {
    const {node, parent} = stack.pop();
    options.guard();
    if (++visited > options.maxNodes) options.sizeError();
    if (node.nodeType === 3) {
      bytes += encoder.encode(node.nodeValue).length;
      if (bytes > options.maxBytes) options.sizeError();
      parent.appendChild(inert.createTextNode(node.nodeValue));
      continue;
    }
    if (node.nodeType !== 1 || node.matches(oasSiteArchiveSkip)) continue;
    if (!['HEAD','TITLE'].includes(node.tagName) && oasSiteCssHidden(node)) continue;
    if (node.matches(oasSiteArchiveGraphics) || oasSiteShadowHost(node)) {
      if (node.getClientRects().length) options.missing?.();
      continue;
    }
    const el = inert.createElement(oasSiteStaticTags.has(node.localName) ? node.localName : 'div');
    for (const name of ['lang','dir','colspan','rowspan','scope','alt','start']) {
      const value = node.getAttribute(name);
      if (value && value.length <= 500) el.setAttribute(name, value);
    }
    // Ordinary public article input is normalized by the Rust converter.
    // Site archives retain their narrower, passive attribute set.
    if (options.article) {
      if (node.localName === 'a' && node.hasAttribute('href') && /^https?:\/\//i.test(node.href)) el.setAttribute('href',node.href);
      const label = node.getAttribute('aria-label') || node.getAttribute('title');
      if (label && label.length <= 500 && !node.textContent.trim()) el.setAttribute('aria-label',label);
    }
    if (node.localName === 'details' && node.open) el.open = true;
    parent.appendChild(el);
    options.copied?.(node, el);
    for (let child = node.lastChild; child; child = child.previousSibling) stack.push({node:child,parent:el});
  }
  return parent.firstElementChild;
}

function oasArticleHtml() {
  const limit = 4*1024*1024;
  const tooLarge = () => { throw Error('CONTENT_UNAVAILABLE'); };
  const tree = oasCopyReadingTree(document.body,{article:true,guard:()=>{},sizeError:tooLarge,maxNodes:100000,maxBytes:limit});
  if (!tree) throw Error('CONTENT_UNAVAILABLE');
  const html = tree.outerHTML;
  if (new TextEncoder().encode(html).length > limit) tooLarge();
  return html;
}
// Copy only passive document structure. Form values, JS/hydration attributes,
// inline handlers, signed URLs and embedded browsing contexts have no place in
// either the archived source or the isolated layout.
function oasSiteArchive(options) {
  const maxBody = 1024 * 1024, maxLayout = 4 * 1024 * 1024;
  const expires = Math.min(options.expires, Date.now() + 400);
  const encoder = new TextEncoder();
  const guard = () => { if (Date.now() >= expires) throw Error('site_archive_budget'); };
  const sizeError = () => { throw Error('site_archive_byte_limit'); };
  let archive_body;
  try {
    guard();
    const original = [], copied = [];
    let missing = options.missing;
    const clone = oasCopyReadingTree(document.documentElement, {guard, sizeError,
      maxNodes:16000, maxBytes:maxBody, missing:() => missing++,
      copied:(source, el) => { original.push(source); copied.push(el); }});
    archive_body = '<!doctype html>' + clone.outerHTML;
    if (encoder.encode(archive_body).length > maxBody) { archive_body = undefined; sizeError(); }
    guard();
    let attributedBytes = 0;
    const budget = {clone, original, copied, guard, charge(value) {
      if (value.length > maxLayout - attributedBytes) sizeError();
      attributedBytes += encoder.encode(value).length;
      if (attributedBytes > maxLayout) sizeError();
    }};
    const layout = oasBuildLayout(options.resources, missing, budget);
    if (encoder.encode(layout.srcdoc).length > maxLayout) sizeError();
    const snapshot = {archive_body, layout};
    // JSON escaping on control characters must also fit the worker transport,
    // which reserves the rest of its envelope for evidence and receipts.
    if (encoder.encode(JSON.stringify(snapshot)).length > 6*1024*1024) sizeError();
    guard();
    return snapshot;
  } catch (error) {
    const reason = ['site_archive_budget','site_archive_byte_limit'].includes(error.message)
      ? error.message : 'site_archive_unavailable';
    return {archive_body, reason};
  }
}
