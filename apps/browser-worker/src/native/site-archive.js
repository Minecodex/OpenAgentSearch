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

const oasSiteArchiveSkip = 'script,style,noscript,template,base,meta,link,form,input,textarea,select,option,button,dialog,[role=dialog],[role=textbox],[contenteditable]:not([contenteditable=false])';
const oasSiteArchiveGraphics = 'iframe,frame,object,embed,canvas,video,audio,svg,math';
const oasSiteStaticTags = new Set('html head title body header footer main nav article section aside h1 h2 h3 h4 h5 h6 div span p br hr a img picture figure figcaption time address table thead tbody tfoot th tr td col colgroup caption ul ol li dl dt dd pre code blockquote b i strong em small sup sub mark del u s ruby rt rp details summary'.split(' '));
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
    const inert = document.implementation.createHTMLDocument('');
    const original = [], copied = [];
    let visited = 0, textSize = 0, missing = options.missing;
    function copy(node, parent) {
      guard();
      if (++visited > 16000) sizeError();
      if (node.nodeType === 3) {
        const value = node.nodeValue;
        if (value.length > maxBody - textSize) sizeError();
        textSize += encoder.encode(value).length;
        if (textSize > maxBody) sizeError();
        parent.appendChild(inert.createTextNode(value));
        return;
      }
      if (node.nodeType !== 1 || node.matches(oasSiteArchiveSkip)) return;
      if (!['HEAD','TITLE'].includes(node.tagName) && oasSiteCssHidden(node)) return;
      if (node.matches(oasSiteArchiveGraphics) || oasSiteShadowHost(node)) {
        if (node.getClientRects().length) missing++;
        return;
      }
      const el = inert.createElement(oasSiteStaticTags.has(node.localName) ? node.localName : 'div');
      for (const name of ['lang','dir','colspan','rowspan','scope','alt']) {
        const value = node.getAttribute(name);
        if (value && value.length <= 500) el.setAttribute(name, value);
      }
      if (node.localName === 'details' && node.open) el.open = true;
      parent.appendChild(el);
      copied.push(el); original.push(node);
      for (let child = node.firstChild; child; child = child.nextSibling) copy(child, el);
    }
    const tree = inert.createDocumentFragment();
    copy(document.documentElement, tree);
    const clone = tree.firstElementChild;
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
