covers: `boot/index.html` `boot/trtos_boot_stub.js` `boot/trtos_boot_os.js` `boot/trtos_boot_menu.js` `boot/trtos_boot_install.js` `boot/trtos_boot_tar.js` `tools/serve.py` `tools/build.py` `tools/test_boot.py`

# Boot chain (not part of the OS)
IDB database `trtos_boot_db`, store `trtos_boot_store`. Key = file name in the boot tar minus `.js` (tools/build.py strips it). Values are bytes.

1. `boot/index.html`: the only hardcoded names are db, store and key `trtos_boot_stub`.
   - No stub: file picker / drop target. Writes every file of a flat tar to its key in one transaction, overwriting, then reloads. Tar is fully parsed first.
   - Stub present: runs it. Success = it resolves within 15 s. Throw or timeout: deletes only the stub and shows the installer.
   - `?trtos_reset` deletes the stub. This is how to reinstall boot scripts, and the way out if a stub loops forever.
2. `boot/trtos_boot_stub.js`: loads the components below, boots `/boot/trtos_kernel.js`, shows the menu on failure or with `?trtos_menu`. It resolves once booted or the menu is up.
3. `boot/trtos_boot_os.js`: `boot(path)` reads a kernel from OPFS and runs it with `trtos_ctx = { readFile, path }`. `readFile` errors for missing files have `trtos_errno: 'ENOENT'`.
- `boot/trtos_boot_menu.js`: retry, boot another OPFS path, run a user-supplied boot script (gets the same kind of `trtos_ctx`, `path` = file name), install rootfs.
- `boot/trtos_boot_install.js`: parse rootfs tar, require the kernel stub and `trtos_root.img`, confirm, wipe all of OPFS, unpack. The rootfs tar is just the plain-OPFS contents; tar permissions are ignored (real ones are inside the image).
- After changing anything in `boot/`, existing installs need `?trtos_reset` and the new boot tar.
- `boot/trtos_boot_tar.js`: ustar files and directories only; other entry types are rejected.

## First install
build.py compiles the shared libraries, then the programs against them (and a static `trtos_hello_static` for the test image), then builds both tars. Run build.py and serve.py, give the page `dist/trtos_boot.tar`, then in the menu pick `dist/trtos_rootfs.tar`, then Retry boot.

## Hosting
Needs localhost or HTTPS plus headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (tools/serve.py sends them).
