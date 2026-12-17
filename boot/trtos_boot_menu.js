// Recovery menu. Plain DOM on purpose, so it works when the display code is broken.
const { os, install } = trtos_ctx;
const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text || '' });
const button = (text, fn) => {
  const b = el('button', text);
  b.onclick = fn;
  const p = el('p');
  p.append(b);
  return p;
};
const picker = (text, fn) => {
  const label = el('label', text + ' '), input = el('input');
  input.type = 'file';
  input.onchange = () => input.files[0] && fn(input.files[0]);
  label.append(input);
  const p = el('p');
  p.append(label);
  return p;
};
function show(message) {
  const root = el('div');
  root.id = 'trtos_boot_menu';
  const path = el('input');
  path.value = '/boot/trtos_kernel.js';
  const attempt = async fn => {
    root.remove();
    try { await fn(); } catch (e) { console.error('trtos_boot:', e); show('Boot failed: ' + e.message); }
  };
  root.append(
    el('p', message),
    button('Retry boot', () => attempt(() => os.boot('/boot/trtos_kernel.js'))),
    path, button('Boot from this path', () => attempt(() => os.boot(path.value))),
    picker('Load a boot script:', file => attempt(async () => os.run(await file.text(), file.name))),
    picker('Install rootfs tar (erases OPFS):', async file => {
      root.remove();
      try { show(await install.run(file)); } catch (e) { show('Install failed: ' + e.message); }
    }),
  );
  document.body.replaceChildren(root);
}
return { show };
