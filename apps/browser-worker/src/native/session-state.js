// Registered once per restored origin, before website scripts execute. These
// values stay in the browser/profile and never enter observations or replay.
(() => {
  const entries=OAS_SESSION_STORAGE[location.origin];
  if(!entries)return;
  for(const [key,value]of entries)sessionStorage.setItem(key,value);
  browser.runtime.sendMessage({op:'site_storage_seeded',origin:location.origin});
})();
