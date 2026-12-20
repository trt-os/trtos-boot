// Rootfs installer: parse everything, confirm, wipe OPFS, unpack.
const { tar } = trtos_ctx;
async function run(file) {
  const entries = tar.parse(new Uint8Array(await file.arrayBuffer()));
  for (const need of ['boot/trtos_kernel.js', 'trtos_root.img'])
    if (!entries.some(e => e.path === need)) throw Error('not a rootfs: no ' + need);
  if (!confirm('Erase ALL files in OPFS and install ' + file.name + '?')) return 'Install cancelled.';
  const root = await navigator.storage.getDirectory();
  const names = [];
  for await (const name of root.keys()) names.push(name);
  for (const name of names) await root.removeEntry(name, { recursive: true });
  for (const e of entries) {
    const parts = e.path.split('/');
    const name = e.dir ? null : parts.pop();
    let dir = root;
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
    if (name === null) continue;
    const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await out.write(e.data);
    await out.close();
  }
  return 'Rootfs installed.';
}
return { run };
