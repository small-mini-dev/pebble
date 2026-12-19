// Smoke test: boots the real app, runs a JS file through the real runner, saves a screenshot.
// Usage: npx electron test/smoke.js
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
require('../main.js');

const errors = [];
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) errors.push(e.message); });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(400);
    const result = await wc.executeJavaScript(`(async () => {
      document.getElementById('btn-new').click();
      const i = document.getElementById('input');
      i.focus();
      document.execCommand('insertText', false, "// smoke\\nconst xs = [3, 1, 2];\\nconsole.log(xs.sort().join(','));\\nconsole.error('warn line');\\n");
      document.getElementById('btn-run').click();
      for (let n = 0; n < 60 && !/Exit/.test(document.getElementById('out-state').textContent); n++) await new Promise(r => setTimeout(r, 100));
      return { out: document.getElementById('out-body').textContent, state: document.getElementById('out-state').textContent,
               run: document.getElementById('btn-run').textContent.trim(), tab: document.querySelector('.tab').className };
    })()`);
    await wait(300);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(__dirname, 'smoke.png'), img.toPNG());
    console.log(JSON.stringify({ result, errors }, null, 2));
    app.exit(result.out.includes('1,2,3') && result.state.startsWith('Exit 0') && !errors.length ? 0 : 1);
  });
});
