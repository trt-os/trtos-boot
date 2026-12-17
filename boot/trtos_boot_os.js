// Stage 2. Reads a kernel from OPFS and starts it.
const readFile = async path => {
  const parts = path.split('/').filter(Boolean), name = parts.pop();
  try {
    let dir = await navigator.storage.getDirectory();
    for (const p of parts) dir = await dir.getDirectoryHandle(p);
    return new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer());
  } catch (e) {
    if (e.name === 'NotFoundError' || e.name === 'TypeMismatchError' || e.name === 'TypeError')
      throw Object.assign(Error('no such file: ' + path), { trtos_errno: 'ENOENT' });
    throw e;
  }
};
const run = async (code, path) => {
  const AsyncFunction = (async () => {}).constructor;
  return new AsyncFunction('trtos_ctx', code)({ readFile, path });
};
return { run, boot: async path => run(new TextDecoder().decode(await readFile(path)), path) };
