// Package installer core, independent of where the files go. A target holds files below a root, paths relative ('a/b'):
//   lstat(path) -> null | { type: 'file' | 'dir' | 'link' }     read(path) -> bytes | null     list(path) -> names ([] if missing)
//   mkdir(path, mode)   write(path, bytes, mode) (replaces)   symlink(path, to)   remove(path) (file or link)   rmdir(path) (fails unless empty)
// Parents exist when a call is made. targets = { early, root }: early = plain OPFS (packages with meta.early), root = the root image.
// Each target keeps its own records, var/lib/trtp/NAME.json: { format, name, version, early, complete, files, dirs }.
// Crash safety: a record with complete:false is written first and lists every file the install may touch (old and new), the
// final record last, so repeating an interrupted install, or removing the package, always finishes the job.
const { trtp } = trtos_ctx;
const DB = 'var/lib/trtp', enc = new TextEncoder(), dec = new TextDecoder();
const fail = msg => { throw Object.assign(Error(msg), { trtos_pkg: true }); };
const parent = p => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const depth = p => p.split('/').length;
const tryOp = async fn => { try { await fn(); } catch (e) { /* already gone, or a directory that is not empty */ } };

async function records(target) {
  const out = new Map();
  for (const name of await target.list(DB)) {
    if (!name.endsWith('.json')) continue;
    let rec;
    try { rec = JSON.parse(dec.decode(await target.read(DB + '/' + name))); } catch (e) { fail(DB + '/' + name + ': unreadable record'); }
    out.set(rec.name, rec);
  }
  return out;
}

async function ensureDir(target, path, created, mode = 0o755) {
  const parts = path.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const p = parts.slice(0, i).join('/'), st = await target.lstat(p);
    if (!st) { await target.mkdir(p, i === parts.length ? mode : 0o755); created.push(p); }
    else if (st.type !== 'dir') fail(p + ': is a ' + (st.type === 'link' ? 'symlink' : 'file') + ', not a directory');
  }
}

async function putRecord(target, rec) {
  await ensureDir(target, DB, []);
  await target.write(DB + '/' + rec.name + '.json', enc.encode(JSON.stringify(rec)), 0o644);
}

// Installs or upgrades one package (bytes of a .trtp) into the target its meta asks for.
async function install(targets, bytes) {
  const { meta, entries } = await trtp.parse(bytes);
  const target = meta.early ? targets.early : targets.root;
  if (!target) fail(meta.name + ': needs the ' + (meta.early ? 'early (plain OPFS)' : 'root image') + ' target, which is not available');
  const recs = await records(target), owner = new Map();
  for (const r of recs.values()) for (const f of r.files) owner.set(f, r.name);
  const old = recs.get(meta.name), files = entries.filter(e => !e.dir), newFiles = files.map(e => e.path);

  // Check everything before touching anything.
  const missing = new Set(), seen = new Map();   // directories to create; lstat cache
  const look = async p => seen.has(p) ? seen.get(p) : (seen.set(p, await target.lstat(p)), seen.get(p));
  const checkDir = async p => {                  // every component of p is a directory or missing
    const parts = p.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const q = parts.slice(0, i).join('/'), st = await look(q);
      if (!st) missing.add(q);
      else if (st.type !== 'dir') fail(q + ': is a ' + (st.type === 'link' ? 'symlink' : 'file') + ' on the target, not a directory');
    }
  };
  for (const e of entries) {
    if (e.dir) await checkDir(e.path);
    else {
      if (parent(e.path)) await checkDir(parent(e.path));
      const st = await look(e.path);
      if (st && st.type === 'dir') fail(e.path + ': is a directory on the target');
      if (st && owner.get(e.path) !== meta.name)
        fail(e.path + (owner.has(e.path) ? ': belongs to ' + owner.get(e.path) : ': exists and belongs to no package'));
    }
  }

  const dirs = [...new Set([...(old ? old.dirs : []), ...missing])];
  const base = { format: 1, name: meta.name, version: meta.version, early: !!meta.early };
  await putRecord(target, { ...base, complete: false, files: [...new Set([...(old ? old.files : []), ...newFiles])], dirs });

  const modes = new Map(entries.filter(e => e.dir).map(e => [e.path, e.mode]));
  for (const p of [...missing].sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1))) await target.mkdir(p, modes.get(p) ?? 0o755);
  for (const e of entries) {
    if (e.dir) continue;
    const st = seen.get(e.path);                 // what was there (ours, or the checks above would have failed)
    if (st && (e.link !== undefined || st.type === 'link')) await target.remove(e.path);   // never write through a symlink
    if (e.link !== undefined) await target.symlink(e.path, e.link);
    else await target.write(e.path, e.data, e.mode);
  }
  const keep = new Set(newFiles);
  for (const f of old ? old.files : []) if (!keep.has(f)) await tryOp(() => target.remove(f));
  await putRecord(target, { ...base, complete: true, files: newFiles, dirs });
  return { name: meta.name, version: meta.version, early: !!meta.early, replaced: old ? old.version : null, files: newFiles.length };
}

// Removes a package from whichever target has a record of it (its recorded files, then the directories it created if empty).
async function remove(targets, name) {
  let found = false;
  for (const target of [targets.early, targets.root]) {
    if (!target) continue;
    const rec = (await records(target)).get(name);
    if (!rec) continue;
    found = true;
    for (const f of rec.files) if (await target.lstat(f)) await target.remove(f);
    for (const d of [...rec.dirs].sort((a, b) => depth(b) - depth(a))) await tryOp(() => target.rmdir(d));
    await target.remove(DB + '/' + name + '.json');
  }
  return found;
}

// Every record of every target: [{ where: 'early' | 'root', ...record }].
async function installed(targets) {
  const out = [];
  for (const where of ['early', 'root']) if (targets[where]) for (const r of (await records(targets[where])).values()) out.push({ where, ...r });
  return out;
}

return { install, remove, installed };
