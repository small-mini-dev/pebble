// End-to-end: a throwaway git repo, Pebble opens it, an "unknown agent" (this script) rewrites a
// file on disk, then Pebble commits. Checks the inferred turn, wet/raised marks, grooves and git.
// Usage: npx electron test/smoke-agent.js
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
require('../main.js');

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pebble-smoke-'));
const file = path.join(repo, 'rates.js');
const g = (...a) => execFileSync('git', a, { cwd: repo, windowsHide: true });
fs.writeFileSync(file, "const BASE = 'x';\n\nfunction rate(a) {\n  return a * 2;\n}\n\nmodule.exports = { rate };\n");
g('init', '-q');
g('-c', 'user.name=smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'empty');
g('add', '-A');
g('-c', 'user.name=smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-q', '-m', 'base');
g('config', 'user.name', 'smoke');
g('config', 'user.email', 'smoke@example.invalid');

const errors = [];
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) errors.push(e.message); });
  win.webContents.once('did-finish-load', async () => {
    const wc = win.webContents;
    const js = (code) => wc.executeJavaScript(code);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = {};
    await wait(300);
    await js(`window.pebble.setFolder(${JSON.stringify(repo)}).then(() => window.__pebble.useFolder(${JSON.stringify(repo)}))`);
    await js(`window.__pebble.openPath(${JSON.stringify(file)})`);
    await wait(800);

    // the "agent": replace the body, add lines, drop one
    fs.writeFileSync(file, "const BASE = 'x';\nconst CACHE = new Map();\n\nfunction rate(a) {\n  if (CACHE.has(a)) return CACHE.get(a);\n  const r = a * 3;\n  CACHE.set(a, r);\n  return r;\n}\n\nmodule.exports = { rate };\n");
    await wait(900);
    Object.assign(out, await js(`(() => { const s = window.__pebble.state(); return {
      agent: s.turn && s.turn.agent, live: s.turn && s.turn.live, steps: s.turn && s.turn.steps.map(x => x.verb + ' ' + x.target + ' +' + x.add + ' -' + x.del),
      wet: document.querySelectorAll('.mk.wet').length, grooves: document.querySelectorAll('.groove').length,
      plus: document.querySelectorAll('#gutter > div.add').length, rowsIn: document.querySelectorAll('.hl .r.in').length,
      status: document.getElementById('st-diff').textContent } })()`));
    await wait(1500);
    const img1 = await wc.capturePage();
    fs.writeFileSync(path.join(__dirname, 'smoke-agent-live.png'), img1.toPNG());

    await wait(6500); // inferred turn ends after 6 s idle, then dries
    out.afterIdle = await js(`(() => { const s = window.__pebble.state(); return { live: s.turn.live, dried: s.turn.dried, state: document.getElementById('agent-state').textContent } })()`);

    await js(`document.getElementById('btn-git').click()`);
    await wait(1200);
    out.gitFiles = await js(`document.getElementById('files').textContent`);
    out.gitHead = await js(`document.getElementById('git-head').textContent + ' / ' + document.getElementById('git-state').textContent`);
    await js(`document.getElementById('msg').value = 'Cache rates'; document.getElementById('push').click()`);
    await wait(2500);
    out.toast = await js(`document.getElementById('toast').textContent`);
    out.afterCommit = await js(`document.getElementById('files').textContent + ' | marks=' + document.querySelectorAll('.mk').length + ' grooves=' + document.querySelectorAll('.groove').length`);
    out.log = execFileSync('git', ['log', '--oneline', '-1'], { cwd: repo }).toString().trim();
    const img2 = await wc.capturePage();
    fs.writeFileSync(path.join(__dirname, 'smoke-agent-done.png'), img2.toPNG());

    console.log(JSON.stringify({ out, errors }, null, 2));
    await js(`localStorage.removeItem('pebble-folder')`);
    process.on('exit', () => { try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* watcher still holds it */ } });
    const ok = out.agent === 'Files' && out.wet > 0 && out.grooves > 0 && /Committed/.test(out.toast) && /Cache rates/.test(out.log) && !errors.length;
    app.exit(ok ? 0 : 1);
  });
});
