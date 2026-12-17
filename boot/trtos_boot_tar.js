// ustar reader for rootfs tars. Files and directories only.
function parse(b) {
  const out = [];
  const str = (o, n) => new TextDecoder().decode(b.subarray(o, o + n)).split('\0')[0];
  for (let o = 0; o + 512 <= b.length && b[o];) {
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : b[o + i];
    if (sum !== parseInt(str(o + 148, 8), 8)) throw Error('not a valid tar');
    const size = parseInt(str(o + 124, 12), 8), type = str(o + 156, 1) || '0';
    const prefix = str(o + 345, 155);
    const parts = ((prefix ? prefix + '/' : '') + str(o, 100)).split('/').filter(p => p && p !== '.');
    if (o + 512 + size > b.length) throw Error('truncated tar');
    if (parts.includes('..')) throw Error('unsafe path in tar');
    if (type !== '0' && type !== '5') throw Error('unsupported tar entry type ' + type);
    if (parts.length) out.push({ path: parts.join('/'), dir: type === '5', data: b.slice(o + 512, o + 512 + size) });
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}
return { parse };
