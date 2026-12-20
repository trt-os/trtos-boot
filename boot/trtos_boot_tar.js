// ustar reader (understands GNU long names and pax path/linkpath). Default: files and directories only, as rootfs tars need.
// parse(bytes, { symlinks: true, strict: true }) is for packages: symlinks too, and a path that is absolute or has an empty,
// '.' or '..' part is an error instead of being tidied up. Entries: { path (tidied), raw (as stored), dir, link, mode, data }.
function parse(b, opts = {}) {
  const out = [], dec = new TextDecoder(), next = {};
  const str = (o, n) => dec.decode(b.subarray(o, o + n)).split('\0')[0];
  for (let o = 0; o + 512 <= b.length && b[o];) {
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : b[o + i];
    if (sum !== parseInt(str(o + 148, 8), 8)) throw Error('not a valid tar');
    const size = parseInt(str(o + 124, 12), 8), type = str(o + 156, 1) || '0';
    if (o + 512 + size > b.length) throw Error('truncated tar');
    const body = b.subarray(o + 512, o + 512 + size);
    const head = { prefix: str(o + 345, 155), name: str(o, 100), link: str(o + 157, 100), mode: parseInt(str(o + 100, 8), 8) || 0 };
    o += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L' || type === 'K') { next[type === 'L' ? 'path' : 'link'] = dec.decode(body).split('\0')[0]; continue; }
    if (type === 'x') {                         // pax records: "<length> <key>=<value>\n"
      for (let p = 0; p < body.length;) {
        const len = parseInt(dec.decode(body.subarray(p, p + 12)), 10);
        if (!(len > 0)) throw Error('bad pax record');
        const [key, ...value] = dec.decode(body.subarray(p, p + len - 1)).replace(/^\d+ /, '').split('=');
        if (key === 'path') next.path = value.join('=');
        if (key === 'linkpath') next.link = value.join('=');
        p += len;
      }
      continue;
    }
    if (type === 'g') continue;
    const raw = next.path ?? ((head.prefix ? head.prefix + '/' : '') + head.name), link = next.link ?? head.link;
    next.path = next.link = undefined;
    const trimmed = raw.replace(/\/+$/, ''), parts = raw.split('/').filter(p => p && p !== '.');
    if (opts.strict && (!trimmed || trimmed.startsWith('/') || raw.includes('\0') || trimmed.split('/').some(p => !p || p === '.' || p === '..')))
      throw Error('unsafe path in tar: ' + JSON.stringify(raw));
    if (parts.includes('..')) throw Error('unsafe path in tar');
    if (type !== '0' && type !== '5' && !(type === '2' && opts.symlinks)) throw Error('unsupported tar entry type ' + type);
    if (parts.length) out.push({ path: parts.join('/'), raw, dir: type === '5', link: type === '2' ? link : undefined, mode: head.mode, data: type === '2' ? new Uint8Array(0) : body.slice() });
  }
  return out;
}
return { parse };
