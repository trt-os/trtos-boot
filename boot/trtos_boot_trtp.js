// .trtp reader (format: docs/packages.md in trtos-pages; its tools/trtp.py is the reference and this must accept and refuse
// exactly what that does). parse(bytes) -> { meta, entries } or throws an Error with trtos_trtp = true.
// entries: { path, dir, link (symlink target), mode, data }, validated: relative paths, files/directories/symlinks only,
// nothing below a symlink of the same package, no path listed twice (two directories are fine).
const { tar } = trtos_ctx;
const NAME = /^[a-z0-9][a-z0-9_.+-]*$/, VERSION = /^\d+\.\d+\.\d+$/;
const bad = msg => { throw Object.assign(Error(msg), { trtos_trtp: true }); };

async function gunzip(b, limit) {                // limit: bytes after decompression, against zip bombs
  const reader = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(), chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { await reader.cancel(); bad('package data is larger than ' + limit + ' bytes'); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  for (let i = 0, at = 0; i < chunks.length; at += chunks[i++].length) out.set(chunks[i], at);
  return out;
}

async function parse(bytes, { limit = 256 << 20 } = {}) {
  let outer;
  try { outer = tar.parse(bytes, { strict: true }); } catch (e) { bad('not a package: ' + e.message); }
  if (outer.length !== 2 || outer[0].raw !== 'meta.json' || outer[1].raw !== 'data' || outer.some(e => e.dir || e.link !== undefined))
    bad('outer tar must hold exactly meta.json then data');
  let meta;
  try { meta = JSON.parse(new TextDecoder().decode(outer[0].data)); } catch (e) { bad('meta.json: ' + e.message); }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) bad('meta.json must be an object');
  if (typeof meta.name !== 'string' || !NAME.test(meta.name)) bad('bad name ' + JSON.stringify(meta.name));
  if (typeof meta.version !== 'string' || !VERSION.test(meta.version)) bad('bad version ' + JSON.stringify(meta.version) + ' (want X.Y.Z)');
  if ('early' in meta && typeof meta.early !== 'boolean') bad('early must be true or false');
  if ((meta.format ?? 1) !== 1) bad('unsupported format ' + JSON.stringify(meta.format));
  let blob = outer[1].data;
  if (blob[0] === 0x1f && blob[1] === 0x8b) {
    try { blob = await gunzip(blob, limit); } catch (e) { if (e.trtos_trtp) throw e; bad('data: ' + e.message); }
  }
  let entries;
  try { entries = tar.parse(blob, { strict: true, symlinks: true }); } catch (e) { bad('data: ' + e.message); }
  const links = new Set(), seen = new Map();
  for (const e of entries) {
    const parts = e.path.split('/');
    for (let i = 1; i < parts.length; i++)
      if (links.has(parts.slice(0, i).join('/'))) bad(e.path + ': goes through the symlink ' + parts.slice(0, i).join('/'));
    if (seen.has(e.path) && !(e.dir && seen.get(e.path))) bad(e.path + ': listed twice');
    seen.set(e.path, e.dir);
    if (e.link !== undefined) links.add(e.path);
    e.mode &= 0o7777;
  }
  return { meta, entries };
}
return { parse };
