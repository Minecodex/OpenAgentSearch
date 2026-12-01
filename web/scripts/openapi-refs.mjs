export function assertBundledReferences(schema) {
  const unresolved = new Set();
  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (typeof value.$ref === "string") {
      const ref = value.$ref;
      let target = schema;
      if (ref !== "#" && !ref.startsWith("#/")) unresolved.add(ref);
      else if (ref !== "#") {
        for (const token of ref.slice(2).split("/").map(part => decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~"))) {
          if (!target || typeof target !== "object" || !Object.prototype.hasOwnProperty.call(target, token)) { target = undefined; break; }
          target = target[token];
        }
        if (target === undefined) unresolved.add(ref);
      }
    }
    Object.values(value).forEach(visit);
  }
  visit(schema);
  if (unresolved.size) throw Error("Unresolved bundled OpenAPI references:\n" + [...unresolved].join("\n"));
}
