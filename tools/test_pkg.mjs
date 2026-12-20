// Tests for the package components of boot/: tar reader, .trtp reader (same rejection cases as trtos-pages tools/test_trtp.py),
// installer core (on an in-memory target) and the plain-OPFS target (on a fake directory handle). Needs only node.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const AsyncFunction = (async () => {}).constructor;
const load = (name, ctx) => new AsyncFunction('trtos_ctx', fs.readFileSync(path.join(here, '../boot', name + '.js'), 'utf8'))(ctx);
const tar = await load('trtos_boot_tar');
const trtp = await load('trtos_boot_trtp', { tar });
const pkg = await load('trtos_boot_pkg', { trtp });
const { opfs } = await load('trtos_boot_pkg_opfs');

let failed = 0;
const ok = (label, cond) => { if (!cond) { failed++; console.log('FAIL', label); } };
const throws = async (label, fn, match) => {
  try { await fn(); } catch (e) { if (!match || String(e.message).includes(match)) return; failed++; return console.log('FAIL', label, '- wrong error:', e.message); }
  failed++; console.log('FAIL', label, '- did not throw');
};
const enc = new TextEncoder(), dec = new TextDecoder();

// ---- tar writer (what python's tarfile or GNU tar would produce)
const F = 'file', D = 'dir', S = 'link', H = 'hard', C = 'chr';
const TYPE = { file: '0', dir: '5', link: '2', hard: '1', chr: '3' };
function header(name, type, size, mode, linkname) {
  const h = new Uint8Array(512), put = (s, o) => h.set(enc.encode(s), o);
  put(name, 0); put(mode.toString(8).padStart(7, '0'), 100); put('0000000', 108); put('0000000', 116);
  put(size.toString(8).padStart(11, '0'), 124); put('00000000000', 136); h.fill(32, 148, 156);
  put(type, 156); put(linkname, 157); put('ustar\0' + '00', 257);
  put(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
function tarOf(entries) {
  const parts = [], block = (data, type, name, mode, link) => {
    parts.push(header(name, type, data.length, mode, link));
    parts.push(data, new Uint8Array((512 - data.length % 512) % 512));
  };
  for (const [name, kind, payload, mode = kind === D ? 0o755 : 0o644] of entries) {
    const data = kind === F ? (typeof payload === 'string' ? enc.encode(payload) : payload) : new Uint8Array(0);
    const link = kind === S || kind === H ? payload : '';
    let short = name;
    if (enc.encode(name).length > 100) { block(enc.encode(name + '\0'), 'L', '././@LongLink', 0, ''); short = name.slice(0, 99); }
    block(data, TYPE[kind], short, mode, link);
  }
  parts.push(new Uint8Array(1024));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
}
const pack = (files, meta = { name: 'p', version: '1.0.0' }, { gz = true, order = ['meta.json', 'data'] } = {}) => {
  const inner = tarOf(files), parts = { 'meta.json': enc.encode(JSON.stringify(meta)), data: gz ? zlib.gzipSync(inner) : inner };
  return tarOf(order.map(n => [n, F, parts[n]]));
};
const accepts = async blob => { try { await trtp.parse(blob); return true; } catch (e) { if (e.trtos_trtp) return false; throw e; } };

// ---- reader: accepts
const f1 = ['a', F, '1'];
ok('plain', await accepts(pack([f1])));
ok('uncompressed data', await accepts(pack([f1], undefined, { gz: false })));
ok('unknown meta key ignored', await accepts(pack([f1], { name: 'p', version: '1.0.0', depends: ['q'] })));
ok('two directories listed twice', await accepts(pack([['d', D], ['d', D]])));
const long = 'share/' + 'y'.repeat(150) + '/f';
const parsed = await trtp.parse(pack([[long, F, 'x']]));
ok('GNU long name', parsed.entries[0].path === long && dec.decode(parsed.entries[0].data) === 'x');
const fx = await trtp.parse(new Uint8Array(fs.readFileSync(path.join(here, 'fixtures/hello-1.0.0.trtp'))));
ok('package made by tools/trtp.py (long path, symlink, modes)', fx.meta.name === 'hello' && fx.meta.format === 1
  && fx.entries.some(e => e.path === 'bin/hi' && e.link === 'hello') && fx.entries.some(e => e.path === 'bin/hello' && e.mode === 0o755)
  && fx.entries.some(e => e.path.length > 130 && e.path.endsWith('/README')));
// ---- reader: rejects (keep in step with trtos-pages tools/test_trtp.py)
for (const [label, blob] of [
  ['absolute path', pack([['/etc/passwd', F, '1']])],
  ['dotdot', pack([['a/../../b', F, '1']])],
  ['dot part', pack([['./a', F, '1']])],
  ['device node', pack([['dev', C, '']])],
  ['hard link', pack([f1, ['b', H, 'a']])],
  ['through symlink', pack([['l', S, '/etc'], ['l/passwd', F, '1']])],
  ['duplicate file', pack([f1, ['a', F, '2']])],
  ['file then directory', pack([f1, ['a', D]])],
  ['directory then file', pack([['a', D], f1])],
  ['symlink then directory', pack([['a', S, 'b'], ['a', D]])],
  ['meta not first', pack([f1], undefined, { order: ['data', 'meta.json'] })],
  ['extra outer member', pack([f1], undefined, { order: ['meta.json', 'data', 'meta.json'] })],
  ['bad version', pack([f1], { name: 'p', version: '1.0' })],
  ['bad name', pack([f1], { name: '../p', version: '1.0.0' })],
  ['early not bool', pack([f1], { name: 'p', version: '1.0.0', early: 'yes' })],
  ['unknown format', pack([f1], { name: 'p', version: '1.0.0', format: 2 })],
  ['meta not object', pack([f1], [])],
  ['garbage', enc.encode('not a tar')],
]) ok('rejects ' + label, !(await accepts(blob)));
await throws('size limit stops a zip bomb', () => trtp.parse(pack([['z', F, new Uint8Array(1 << 20)]]), { limit: 1000 }), 'larger than');

// ---- targets
const parent = p => p.slice(0, Math.max(0, p.lastIndexOf('/')));
function memory() {
  const m = new Map([['', { type: 'dir' }]]), need = p => { if (m.get(parent(p))?.type !== 'dir') throw Error('no directory for ' + p); };
  return {
    m, writes: 0,
    async lstat(p) { const e = m.get(p); return e ? { type: e.type } : null; },
    async read(p) { const e = m.get(p); return e?.type === 'file' ? e.data : null; },
    async list(p) { return [...m.keys()].filter(k => k && parent(k) === p).map(k => k.split('/').pop()); },
    async mkdir(p, mode) { need(p); if (m.has(p)) throw Error('exists ' + p); m.set(p, { type: 'dir', mode }); },
    async write(p, data, mode) {
      need(p); const e = m.get(p);
      if (e?.type === 'dir') throw Error('is a directory ' + p);
      if (e?.type === 'link') throw Error('wrote through a symlink ' + p);
      if (this.failAt && ++this.writes === this.failAt) throw Error('disk full');
      m.set(p, { type: 'file', data, mode });
    },
    async symlink(p, to) { need(p); if (m.has(p)) throw Error('exists ' + p); m.set(p, { type: 'link', to }); },
    async remove(p) { const e = m.get(p); if (!e || e.type === 'dir') throw Error('cannot remove ' + p); m.delete(p); },
    async rmdir(p) { if (m.get(p)?.type !== 'dir' || [...m.keys()].some(k => k && parent(k) === p)) throw Error('cannot rmdir ' + p); m.delete(p); },
    text: p => dec.decode(m.get(p)?.data),
    rec: n => JSON.parse(dec.decode(m.get('var/lib/trtp/' + n + '.json').data)),
  };
}
const snapshot = t => JSON.stringify([...t.m].map(([k, v]) => [k, v.type, v.data && [...v.data], v.to]));
const P = (name, version, files, extra = {}) => pack(files, { name, version, ...extra });

// ---- installer core
{
  const T = memory();
  const r = await pkg.install({ root: T }, P('hello', '1.0.0', [['bin', D, '', 0o750], ['bin/hello', F, 'v1', 0o755], ['bin/hi', S, 'hello'], ['etc/hello.conf', F, 'c']]));
  ok('install result', r.name === 'hello' && r.replaced === null && r.files === 3);
  ok('files, modes, symlink', T.text('bin/hello') === 'v1' && T.m.get('bin/hello').mode === 0o755 && T.m.get('bin/hi').to === 'hello' && T.m.get('bin').mode === 0o750);
  const rec = T.rec('hello');
  ok('record complete, with files and created dirs', rec.complete && rec.files.length === 3 && rec.dirs.includes('bin') && rec.dirs.includes('etc'));
  const up = await pkg.install({ root: T }, P('hello', '1.1.0', [['bin/hello', F, 'v2', 0o755], ['bin/hi', S, 'hello']]));
  ok('upgrade replaces, drops stale files', up.replaced === '1.0.0' && T.text('bin/hello') === 'v2' && !T.m.has('etc/hello.conf') && T.rec('hello').version === '1.1.0');
  ok('stale directory stays recorded until removal', T.rec('hello').dirs.includes('etc'));
  ok('upgrade turns own symlink into a file without writing through it', (await pkg.install({ root: T }, P('hello', '1.2.0', [['bin/hello', F, 'v3'], ['bin/hi', F, 'now a file']]))).files === 2 && T.m.get('bin/hi').type === 'file');
  T.m.set('keep', { type: 'dir' });
  await pkg.install({ root: T }, P('other', '1.0.0', [['keep/x', F, 'x'], ['usr/o', F, 'o']]));
  const before = snapshot(T);
  await throws('conflict with another package', () => pkg.install({ root: T }, P('third', '1.0.0', [['fresh', F, 'f'], ['usr/o', F, 'steal']])), 'belongs to other');
  ok('a refused install changes nothing', snapshot(T) === before);
  T.m.set('stray', { type: 'file', data: enc.encode('mine') });
  await throws('existing file of no package', () => pkg.install({ root: T }, P('third', '1.0.0', [['stray', F, 'x']])), 'belongs to no package');
  T.m.set('lnk', { type: 'link', to: '/etc' });
  await throws('symlink on the target in the way', () => pkg.install({ root: T }, P('third', '1.0.0', [['lnk/passwd', F, 'x']])), 'symlink');
  await throws('file where a directory is needed', () => pkg.install({ root: T }, P('third', '1.0.0', [['stray/x', F, 'x']])), 'not a directory');
  await throws('directory where a file is', () => pkg.install({ root: T }, P('third', '1.0.0', [['keep', F, 'x']])), 'directory');
  ok('removal keeps what it did not create', await pkg.remove({ root: T }, 'other') && !T.m.has('usr') && !T.m.has('usr/o') && T.m.has('keep') && !T.m.has('keep/x') && !T.m.has('var/lib/trtp/other.json'));
  ok('removing an unknown package says so', (await pkg.remove({ root: T }, 'nope')) === false);
}
{ // interrupted install, then repeated
  const T = memory(), files = [['a', F, '1'], ['d/b', F, '2'], ['d/c', F, '3']];
  T.failAt = 3;                                  // writes: pending record, a, then d/b fails
  await throws('disk full midway', () => pkg.install({ root: T }, P('p', '1.0.0', files)), 'disk full');
  ok('record says incomplete and lists every file', T.rec('p').complete === false && T.rec('p').files.length === 3);
  T.failAt = 0;
  await pkg.install({ root: T }, P('p', '1.0.0', files));
  ok('repeating finishes the job', T.rec('p').complete && T.text('d/c') === '3');
  const T2 = memory();
  await pkg.install({ root: T2 }, P('p', '1.0.0', [['old', F, 'o'], ['keep', F, 'k']]));
  T2.failAt = 2; T2.writes = 0;
  await throws('upgrade interrupted', () => pkg.install({ root: T2 }, P('p', '2.0.0', [['keep', F, 'k2'], ['new', F, 'n']])), 'disk full');
  ok('pending record covers old and new files', T2.rec('p').complete === false && ['old', 'keep', 'new'].every(f => T2.rec('p').files.includes(f)));
  T2.failAt = 0;
  await pkg.install({ root: T2 }, P('p', '2.0.0', [['keep', F, 'k2'], ['new', F, 'n']]));
  ok('repeated upgrade removes the stale file', !T2.m.has('old') && T2.rec('p').complete && T2.text('new') === 'n');
  await pkg.remove({ root: T2 }, 'p');
  ok('remove after an interrupted install cleans up', ![...T2.m.keys()].some(k => ['keep', 'new', 'old', 'd'].includes(k)));
}
{ // early / root split
  const E = memory(), R = memory();
  const early = P('core', '0.1.0', [['boot/core.js', F, 'k']], { early: true }), plain = P('app', '1.0.0', [['bin/app', F, 'a']]);
  await pkg.install({ early: E, root: R }, early); await pkg.install({ early: E, root: R }, plain);
  ok('early package goes to the early target only', E.m.has('boot/core.js') && !R.m.has('boot/core.js') && E.m.has('var/lib/trtp/core.json') && E.rec('core').early === true);
  ok('other package goes to the root target only', R.m.has('bin/app') && !E.m.has('bin/app'));
  ok('installed() lists both targets', JSON.stringify((await pkg.installed({ early: E, root: R })).map(r => [r.where, r.name]).sort()) === '[["early","core"],["root","app"]]');
  await throws('no root image yet', () => pkg.install({ early: E }, plain), 'root image');
  await throws('no early target', () => pkg.install({ root: R }, early), 'early');
  ok('remove finds the package in either target', await pkg.remove({ early: E, root: R }, 'core') && !E.m.has('boot/core.js'));
}

// ---- plain OPFS target on a fake directory handle (same error names as the browser's)
class Dir {
  constructor() { this.kind = 'directory'; this.items = new Map(); }
  async getDirectoryHandle(n, o) {
    const e = this.items.get(n);
    if (e instanceof Dir) return e;
    if (e) throw new DOMException('file', 'TypeMismatchError');
    if (!o?.create) throw new DOMException('missing', 'NotFoundError');
    const d = new Dir(); this.items.set(n, d); return d;
  }
  async getFileHandle(n, o) {
    const e = this.items.get(n);
    if (e instanceof Dir) throw new DOMException('dir', 'TypeMismatchError');
    if (!e && !o?.create) throw new DOMException('missing', 'NotFoundError');
    const file = e || { data: new Uint8Array(0) }; this.items.set(n, file);
    return { getFile: async () => ({ arrayBuffer: async () => file.data.slice().buffer }), createWritable: async () => { let buf; return { write: async b => { buf = b.slice(); }, close: async () => { file.data = buf; } }; } };
  }
  async removeEntry(n) {
    const e = this.items.get(n);
    if (!e) throw new DOMException('missing', 'NotFoundError');
    if (e instanceof Dir && e.items.size) throw new DOMException('not empty', 'InvalidModificationError');
    this.items.delete(n);
  }
  async *keys() { yield* this.items.keys(); }
}
{
  const root = new Dir(), O = opfs(root);
  ok('lstat of nothing', (await O.lstat('a')) === null && (await O.lstat('a/b')) === null);
  await O.mkdir('a'); await O.write('a/f', enc.encode('hi'));
  ok('lstat file and dir', (await O.lstat('a/f')).type === 'file' && (await O.lstat('a')).type === 'dir');
  ok('read, list', dec.decode(await O.read('a/f')) === 'hi' && (await O.read('a/none')) === null && (await O.list('a')).join() === 'f' && (await O.list('zz')).length === 0 && (await O.list('')).join() === 'a');
  await O.write('a/f', enc.encode('replaced'));
  ok('write replaces', dec.decode(await O.read('a/f')) === 'replaced');
  await throws('rmdir of a non-empty directory fails', () => O.rmdir('a'));
  await O.remove('a/f'); await O.rmdir('a');
  ok('remove and rmdir', (await O.lstat('a')) === null);
  await throws('no symlinks', () => O.symlink('x', 'y'), 'symlinks');
  const E = opfs(new Dir());
  await pkg.install({ early: E }, P('core', '0.1.0', [['boot/trtos_core/x.js', F, 'x']], { early: true }));
  ok('early install on OPFS', dec.decode(await E.read('boot/trtos_core/x.js')) === 'x' && JSON.parse(dec.decode(await E.read('var/lib/trtp/core.json'))).complete);
  await throws('early package with a symlink is refused', () => pkg.install({ early: E }, P('bad', '0.1.0', [['l', S, 't']], { early: true })), 'symlinks');
  ok('removal on OPFS', await pkg.remove({ early: E }, 'core') && (await E.lstat('boot')) === null && (await E.lstat('var/lib/trtp/core.json')) === null);
}
console.log(failed ? failed + ' FAILED' : 'pkg tests passed');
process.exit(failed ? 1 : 0);
