// Install target (see trtos_boot_pkg.js) on plain OPFS: for the early packages and their records. OPFS has no symlinks,
// modes or owners, so symlink() fails and modes are ignored. opfs(rootHandle) wraps a FileSystemDirectoryHandle,
// normally `await navigator.storage.getDirectory()`.
function opfs(root) {
  const gone = e => e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');
  const split = path => [path.split('/').slice(0, -1), path.split('/').pop()];
  async function dirAt(parts) {                  // directory handle, or null when a component is missing or not a directory
    let d = root;
    for (const p of parts) {
      try { d = await d.getDirectoryHandle(p); } catch (e) { if (gone(e)) return null; throw e; }
    }
    return d;
  }
  async function parentOf(path) {
    const [dirs, name] = split(path), d = await dirAt(dirs);
    if (!d) throw Object.assign(Error('no such directory for ' + path), { name: 'NotFoundError' });
    return [d, name];
  }
  return {
    async lstat(path) {
      const [dirs, name] = split(path), d = await dirAt(dirs);
      if (!d) return null;
      try { await d.getFileHandle(name); return { type: 'file' }; } catch (e) { if (e.name !== 'TypeMismatchError' && e.name !== 'NotFoundError') throw e; }
      try { await d.getDirectoryHandle(name); return { type: 'dir' }; } catch (e) { if (gone(e)) return null; throw e; }
    },
    async read(path) {
      const [d, name] = await parentOf(path).catch(() => [null]);
      if (!d) return null;
      try { return new Uint8Array(await (await (await d.getFileHandle(name)).getFile()).arrayBuffer()); } catch (e) { if (gone(e)) return null; throw e; }
    },
    async list(path) {
      const d = await dirAt(path ? path.split('/') : []), names = [];
      if (d) for await (const name of d.keys()) names.push(name);
      return names;
    },
    async mkdir(path) { const [d, name] = await parentOf(path); await d.getDirectoryHandle(name, { create: true }); },
    async write(path, bytes) {
      const [d, name] = await parentOf(path), w = await (await d.getFileHandle(name, { create: true })).createWritable();
      await w.write(bytes);
      await w.close();
    },
    async symlink() { throw Error('plain OPFS has no symlinks: a package with symlinks cannot be early'); },
    async remove(path) { const [d, name] = await parentOf(path); await d.removeEntry(name); },
    async rmdir(path) { const [d, name] = await parentOf(path); await d.removeEntry(name); },   // not recursive: fails unless empty
  };
}
return { opfs };
