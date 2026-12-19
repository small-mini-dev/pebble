const { app, BrowserWindow, ipcMain, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const { spawn } = require('child_process');

const BAR = { dark: { color: '#121314', symbolColor: '#e8e6e3' }, light: { color: '#e9e7e3', symbolColor: '#1d1c1a' } };

const fsSync = require('fs');
const git = require('./lib/git');
const { AgentWatch } = require('./lib/agents');
const ask = require('./lib/ask');
const syntax = require('./lib/syntax');

let win;
let child = null;
let allowClose = false;

/* ---------- workspace: folder, file watcher, agent log ---------- */

let root = null;
let watcher = null;
let agent = null;
const IGNORE = /(^|[\\/])(\.git|node_modules|\.pebble-run[^\\/]*|dist|build|out|\.next|__pycache__)([\\/]|$)/;
const pending = new Map();

const send = (channel, data) => win && !win.isDestroyed() && win.webContents.send(channel, data);

async function readText(p) {
  try {
    const st = await fs.stat(p);
    if (!st.isFile()) return undefined;
    if (st.size > 2 * 1024 * 1024) return undefined;
    const buf = await fs.readFile(p);
    if (buf.includes(0)) return undefined; // binary
    return buf.toString('utf8').replace(/\r\n/g, '\n');
  } catch (err) {
    return err.code === 'ENOENT' ? null : undefined;
  }
}

function setRoot(dir) {
  if (watcher) watcher.close();
  if (agent) agent.stop();
  root = dir;
  try {
    watcher = fsSync.watch(dir, { recursive: true }, (_type, name) => {
      if (!name || IGNORE.test(name)) return;
      const full = path.join(dir, name);
      clearTimeout(pending.get(full));
      pending.set(full, setTimeout(async () => {
        pending.delete(full);
        const content = await readText(full);
        if (content !== undefined) send('fs:change', { path: full, content });
      }, 90));
    });
  } catch {
    watcher = null;
  }
  agent = new AgentWatch(dir, (ev) => send('agent:event', ev));
  agent.start();
}

ipcMain.handle('folder:open', async () => {
  const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (res.canceled) return null;
  setRoot(res.filePaths[0]);
  return res.filePaths[0];
});
ipcMain.handle('folder:set', (_e, dir) => { setRoot(dir); return dir; });
ipcMain.handle('file:read', async (_e, p) => ({ path: p, content: await readText(p) }));
ipcMain.handle('git:head', (_e, p) => git.headContent(p).catch(() => null));
ipcMain.handle('git:status', () => (root ? git.status(root).catch((e) => ({ repo: false, error: e.message })) : { repo: false }));
ipcMain.handle('git:commit', (_e, msg) => (root ? git.commitAndPush(root, msg) : { error: 'Open a folder first.' }));

ipcMain.handle('agent:list', () => ask.available());
ipcMain.handle('agent:ask', (_e, { id, prompt }) => {
  if (!root) return { error: 'Open a folder first.' };
  const res = ask.ask(root, id, prompt, (r) => send('agent:done', r));
  // the new session log appears within a second or two; look for it sooner than the regular scan
  if (res.ok && agent) agent.expecting = Date.now();
  if (res.ok && agent) [1200, 3000, 6000].forEach((ms) => setTimeout(() => agent && agent.scan(), ms));
  return res;
});
ipcMain.handle('agent:stop', () => ask.stop());
ipcMain.handle('syntax:check', (_e, data) => syntax.check(data));

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 520,
    minHeight: 360,
    backgroundColor: BAR.dark.color,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...BAR.dark, height: 44 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));

  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    win.webContents.send('app:close-request');
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { ask.stop(); syntax.cleanup(); });

ipcMain.handle('theme:set', (_e, mode) => {
  nativeTheme.themeSource = mode;
  if (win && win.setTitleBarOverlay) win.setTitleBarOverlay({ ...BAR[mode], height: 44 });
});

ipcMain.handle('file:open', async () => {
  const res = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], defaultPath: root || undefined });
  if (res.canceled) return [];
  return Promise.all(
    res.filePaths.map(async (p) => {
      try {
        const stat = await fs.stat(p);
        if (stat.size > 5 * 1024 * 1024) return { path: p, error: 'File is over 5 MB.' };
        return { path: p, content: await fs.readFile(p, 'utf8') };
      } catch (err) {
        return { path: p, error: err.code === 'EACCES' ? 'No permission to read it.' : err.message };
      }
    })
  );
});

ipcMain.handle('file:save', async (_e, { filePath, content, name }) => {
  let target = filePath;
  if (!target) {
    const res = await dialog.showSaveDialog(win, { defaultPath: name || 'untitled.js' });
    if (res.canceled) return { canceled: true };
    target = res.filePath;
  }
  try {
    await fs.writeFile(target, content, 'utf8');
    return { path: target };
  } catch (err) {
    return { error: err.code === 'EACCES' || err.code === 'EPERM' ? 'No permission to write there.' : err.message };
  }
});

ipcMain.handle('dialog:unsaved', async (_e, names) => {
  const one = names.length === 1;
  const res = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['Save', "Don't save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    message: one ? `Save changes to ${names[0]}?` : `Save changes to ${names.length} files?`,
    detail: 'Unsaved changes are lost otherwise.',
  });
  return ['save', 'discard', 'cancel'][res.response];
});

ipcMain.handle('app:close', () => {
  allowClose = true;
  win.close();
});

const RUNNERS = {
  js: () => ({ cmd: process.execPath, args: [], env: { ELECTRON_RUN_AS_NODE: '1' } }),
  py: () => ({ cmd: syntax.pythonCmd() || (process.platform === 'win32' ? 'python' : 'python3'), args: ['-u'], env: {} }),
};

ipcMain.handle('run:start', async (_e, { filePath, content, kind, ext }) => {
  if (child) return { error: 'Something is already running.' };
  const runner = RUNNERS[kind];
  if (!runner) return { error: 'Only .js and .py files can run.' };

  let script = filePath;
  let cwd = filePath ? path.dirname(filePath) : os.tmpdir();
  if (!filePath || content != null) {
    const dir = filePath ? path.dirname(filePath) : os.tmpdir();
    script = path.join(dir, `.pebble-run-${process.pid}${ext}`);
    try {
      await fs.writeFile(script, content, 'utf8');
    } catch {
      script = path.join(os.tmpdir(), `pebble-run-${process.pid}${ext}`);
      await fs.writeFile(script, content, 'utf8');
      cwd = os.tmpdir();
    }
  }
  const temp = script !== filePath ? script : null;
  const { cmd, args, env } = runner();
  const started = Date.now();

  try {
    child = spawn(cmd, [...args, script], { cwd, env: { ...process.env, ...env }, windowsHide: true });
  } catch (err) {
    return { error: err.message };
  }

  const send = (channel, data) => win && !win.isDestroyed() && win.webContents.send(channel, data);
  child.stdout.on('data', (d) => send('run:data', { stream: 'out', text: d.toString() }));
  child.stderr.on('data', (d) => send('run:data', { stream: 'err', text: d.toString() }));
  child.on('error', (err) => {
    const msg = err.code === 'ENOENT' ? `${cmd} was not found. Install it or add it to PATH.` : err.message;
    send('run:data', { stream: 'err', text: msg + '\n' });
  });
  child.on('close', (code) => {
    child = null;
    if (temp) fs.unlink(temp).catch(() => {});
    send('run:exit', { code, ms: Date.now() - started });
  });
  return { ok: true };
});

ipcMain.handle('run:stop', () => {
  if (child) child.kill();
});
