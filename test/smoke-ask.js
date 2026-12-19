// Syntax cracks for JS / JSON / Python, then one real prompt to an installed agent CLI.
// Usage: npx electron test/smoke-ask.js [claude|codex|none]
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
require('../main.js');

const which = process.argv.find((a) => /^(claude|codex|none)$/.test(a)) || 'claude';
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pebble-ask-'));
const files = {
  js: path.join(repo, 'bad.js'),
  json: path.join(repo, 'bad.json'),
  py: path.join(repo, 'bad.py'),
};
fs.writeFileSync(files.js, "import fs from 'fs';\n\nexport function f(a) {\n  return a +;\n}\n");
fs.writeFileSync(files.json, '{\n  "a": 1,\n  "b": 2,\n}\n');
fs.writeFileSync(files.py, 'def f(x):\n    return x +\n');
fs.writeFileSync(path.join(repo, 'note.txt'), 'pebble\n');
execFileSync('git', ['init', '-q'], { cwd: repo });

const errors = [];
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) errors.push(e.message); });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const js = (code) => wc.executeJavaScript(code);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = {};
    await wait(400);
    await js(`window.pebble.setFolder(${JSON.stringify(repo)}).then(() => window.__pebble.useFolder(${JSON.stringify(repo)}))`);
    for (const [k, f] of Object.entries(files)) {
      await js(`window.__pebble.openPath(${JSON.stringify(f)})`);
      await wait(2200);
      out[k] = await js(`({ crack: !!document.querySelector('.crack'), status: document.getElementById('st-err').hidden ? '' : document.getElementById('st-err').textContent, gutter: (document.querySelector('#gutter .err') || {}).textContent || '' })`);
    }
    const shot = await wc.capturePage();
    fs.writeFileSync(path.join(__dirname, 'smoke-ask-py.png'), shot.toPNG());

    // fix the JS file by typing: the crack must go away
    await js(`window.__pebble.openPath(${JSON.stringify(files.js)})`);
    await wait(300);
    await js(`(() => { const i = document.getElementById('input'); i.focus(); const p = i.value.indexOf('+;') + 1; i.setSelectionRange(p, p); document.execCommand('insertText', false, ' 1'); })()`);
    await wait(3500);
    out.jsFixed = await js(`({ crack: !!document.querySelector('.crack'), status: document.getElementById('st-err').hidden })`);
    await js(`document.execCommand('undo')`);
    await wait(2200);
    const shot2 = await wc.capturePage();
    fs.writeFileSync(path.join(__dirname, 'smoke-ask-js.png'), shot2.toPNG());

    out.agents = await js(`Array.from(document.getElementById('ask-agent').options).map(o => o.text)`);
    out.askVisible = await js(`!document.getElementById('ask').hidden`);

    if (which !== 'none') {
      await js(`(() => { const s = document.getElementById('ask-agent'); s.value = ${JSON.stringify(which)}; s.dispatchEvent(new Event('change')); const p = document.getElementById('prompt'); p.value = 'Append the line hello to note.txt. Do nothing else and do not run commands.'; p.dispatchEvent(new Event('input')); document.getElementById('ask').requestSubmit(); })()`);
      await wait(1500);
      out.whileRunning = await js(`({ disabled: document.getElementById('prompt').disabled, send: document.getElementById('ask-send').getAttribute('aria-label'), prompt: (document.querySelector('.say.you') || {}).textContent || '' })`);
      const t0 = Date.now();
      while (Date.now() - t0 < 180000) {
        await wait(2000);
        const busy = await js(`document.getElementById('prompt').disabled`);
        if (!busy) break;
      }
      await wait(4000);
      out.after = await js(`(() => { const s = window.__pebble.state(); return { agent: s.agentInfo.name, steps: s.turn && s.turn.steps.map(x => x.verb + ' ' + (x.target || '')), live: s.turn && s.turn.live, toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent } })()`);
      out.log = await js(`Array.from(document.querySelectorAll('#log li')).map(l => l.className + ': ' + l.textContent.slice(0, 120))`);
      out.note = fs.readFileSync(path.join(repo, 'note.txt'), 'utf8');
      const shot3 = await wc.capturePage();
      fs.writeFileSync(path.join(__dirname, 'smoke-ask-agent.png'), shot3.toPNG());
    }

    console.log(JSON.stringify({ out, errors }, null, 2));
    await js(`localStorage.removeItem('pebble-folder')`);
    process.on('exit', () => { try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* still watched */ } });
    const ok = out.js.crack && out.json.crack && !out.jsFixed.crack && !errors.length;
    app.exit(ok ? 0 : 1);
  });
});
