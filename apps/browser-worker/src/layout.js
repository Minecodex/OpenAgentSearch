const resources = arguments[0];
const site = arguments[2];
const clone = site?.clone || document.documentElement.cloneNode(true);
let missing = arguments[1];
const original = site?.original || [document.documentElement, ...document.documentElement.querySelectorAll("*")];
const copied = site?.copied || [clone, ...clone.querySelectorAll("*")];
clone.querySelectorAll("script,noscript,iframe,object,embed,base,meta[http-equiv]").forEach(el => el.remove());
const rewrite = (css, base) => {
  if (site && css.length > 256*1024) throw Error("site_archive_byte_limit");
  let expanded = 0;
  const result = css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_, q, raw) => {
  if (raw.startsWith("#") || raw.startsWith("data:") && (!site || safeInline(raw))) return "url(" + JSON.stringify(raw) + ")";
  let absolute;
  try { absolute = new URL(raw, base).href; } catch { missing++; return "none"; }
  const saved = resources[absolute];
  if (!saved || site && !safeInline(saved)) { missing++; return "none"; }
  if (site && (expanded += saved.length) > 4*1024*1024) throw Error("site_archive_byte_limit");
  return "url(" + JSON.stringify(saved) + ")";
}).replace(/@import[^;]+;/gi, "");
  // CSS image-set can also contain a URL as a bare quoted string. The
  // archived declaration may only refer to bytes already in this document.
  if (site && /\b(?:https?|blob|file|javascript):|(?:image-set|cross-fade|image)\(\s*['"]/i.test(result)) {
    missing++; return "none";
  }
  return result;
};
// Keep font faces and pseudo elements in addition to the frozen computed box
// styles. Resolving a stylesheet URL uses that sheet's own base URL.
const extra = [];
const safeInline = value => value.length <= 4*1024*1024 && /^data:(?:image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon)|font\/[\w-]+|application\/(?:font-woff|vnd\.ms-fontobject));base64,[A-Za-z0-9+/=]+$/i.test(value);
const addStyle = value => { site?.charge(value); extra.push(value); };
const fontFace = (rule, base) => {
  if (!site) { addStyle(rewrite(rule.cssText, base)); return; }
  const declarations = ["font-family","src","font-style","font-weight","font-stretch","unicode-range"]
    .filter(name => rule.style.getPropertyValue(name))
    .map(name => name + ":" + rewrite(rule.style.getPropertyValue(name), base));
  addStyle("@font-face{" + declarations.join(";") + "}");
};
const visited = new Set();
const stylesheet = (sheet) => {
  if (!sheet || visited.has(sheet)) return;
  visited.add(sheet);
  const base = sheet.href || document.baseURI;
  try {
    for (const rule of sheet.cssRules) {
      site?.guard();
      if (rule.type === CSSRule.IMPORT_RULE) stylesheet(rule.styleSheet);
      else if (rule.type === CSSRule.FONT_FACE_RULE) fontFace(rule, base);
      else if (rule.cssRules) {
        for (const nested of rule.cssRules) {
          site?.guard();
          if (nested.type === CSSRule.FONT_FACE_RULE) fontFace(nested, base);
        }
      }
    }
  } catch (error) {
    if (site && error.message?.startsWith("site_archive_")) throw error;
    const saved = resources[base];
    if (saved) {
      try {
        const raw = new TextDecoder().decode(Uint8Array.from(atob(saved.split(",")[1]), c => c.charCodeAt(0)));
        for (const face of raw.match(/@font-face\s*\{[^}]*\}/gi) || []) {
          if (!site) { addStyle(rewrite(face, base)); continue; }
          site.guard();
          if (face.length > 256*1024) throw Error("site_archive_byte_limit");
          const parsed = new CSSStyleSheet(); parsed.replaceSync(face);
          if (parsed.cssRules[0]?.type === CSSRule.FONT_FACE_RULE) fontFace(parsed.cssRules[0], base);
        }
      } catch (error) { if (site && error.message?.startsWith("site_archive_")) throw error; missing++; }
    } else missing++;
  }
};
[...document.styleSheets].forEach(stylesheet);
// Site verification has a shared query deadline. Store repeated computed
// declarations once and omit custom properties, which can contain page data.
const siteProperties = "display position float box-sizing top right bottom left width min-width max-width height min-height max-height margin padding border border-radius background-color background-image background-size background-position background-repeat color opacity font-family font-size font-weight font-style line-height text-align text-decoration white-space vertical-align list-style-type flex flex-direction flex-wrap align-items align-self justify-content gap grid-template-columns grid-template-rows grid-column grid-row overflow table-layout border-collapse object-fit".split(" ");
const classes = new Map();
for (let i = 0; i < copied.length; i++) {
  site?.guard();
  const el = copied[i], source = original[i];
  if (!el.parentNode && el !== clone) continue;
  for (const attr of [...el.attributes]) {
    if (/^on/i.test(attr.name) || ["href","src","srcset","action","formaction","ping","background"].includes(attr.name)) el.removeAttribute(attr.name);
  }
  if (source && i < 6000) {
    const style = getComputedStyle(source);
    const declarations = site
      ? siteProperties.map(name => name + ":" + rewrite(style.getPropertyValue(name), document.baseURI)).join(";")
      : rewrite([...style].map(name => name + ":" + style.getPropertyValue(name)).join(";"), document.baseURI);
    if (site) {
      let name = classes.get(declarations);
      if (!name) { name = "oas-" + classes.size; addStyle("." + name + "{" + declarations + "}"); classes.set(declarations, name); }
      el.setAttribute("class", name);
    } else {
      el.setAttribute("style", declarations);
      el.setAttribute("data-oas-archive",String(i));
    }
    for (const pseudo of site ? [] : ["::before","::after"]) {
      const computed=getComputedStyle(source,pseudo);
      if (computed.content && !["none","normal","\"\""].includes(computed.content)) {
        extra.push(`[data-oas-archive="${i}"]${pseudo}{`+rewrite([...computed].map(name=>name+":"+computed.getPropertyValue(name)).join(";"),document.baseURI)+"}");
      }
    }
  } else if (source && i >= 6000) {
    missing++;
  }
  if (source?.tagName === "IMG") {
    const src=source.currentSrc||source.src;
    const saved = src.startsWith("data:")?src:resources[src];
    if (saved && (!site || safeInline(saved))) { site?.charge(saved); el.setAttribute("src", saved); }
    else { missing++; el.setAttribute("alt", source.alt || "Archived image unavailable"); }
  }
  if (el.tagName === "A") el.removeAttribute("target");
  if (el.tagName === "STYLE") el.textContent = rewrite(el.textContent, document.baseURI);
  if (el.tagName === "LINK") el.remove();
}
const archivedStyles=document.createElement("style");
const css=extra.join("\n");
archivedStyles.textContent=site ? css.replaceAll("<","\\3c ") : css;
clone.querySelector("head")?.append(archivedStyles);
const policy = document.createElement("meta");
policy.httpEquiv = "Content-Security-Policy";
policy.content = "default-src 'none'; style-src 'unsafe-inline' data:; img-src data:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'";
clone.querySelector("head")?.prepend(policy);
return {state: missing ? "partial" : "complete", srcdoc: "<!doctype html>" + clone.outerHTML,
  missing_resource_count: missing, ...(missing ? {reason:"asset_not_captured"} : {}),
  viewport: {width: innerWidth, height: innerHeight}};
