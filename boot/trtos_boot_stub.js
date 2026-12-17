// Stage 1. Loads the other boot components from IDB, then boots. Resolve = stage 0 is satisfied.
const db = await new Promise((ok, no) => {
  const r = indexedDB.open('trtos_boot_db', 1);
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const load = async (key, ctx) => {
  const code = await new Promise((ok, no) => {
    const r = db.transaction('trtos_boot_store').objectStore('trtos_boot_store').get(key);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  if (!code) throw Error('missing boot component ' + key);
  const AsyncFunction = (async () => {}).constructor;
  return new AsyncFunction('trtos_ctx', new TextDecoder().decode(code))(ctx);
};
const tar = await load('trtos_boot_tar');
const os = await load('trtos_boot_os');
const install = await load('trtos_boot_install', { tar });
const menu = await load('trtos_boot_menu', { os, install });
const forced = new URLSearchParams(location.search).has('trtos_menu');
if (forced) menu.show('Menu requested.');
else try { await os.boot('/boot/trtos_kernel.js'); }
catch (e) { console.error('trtos_boot:', e); menu.show('Boot failed: ' + e.message); }
