// Sends a prompt to a coding agent CLI installed on this machine, run in the open folder.
// What the agent then does is read back from its own log by lib/agents.js, like any other session.
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const isWin = process.platform === 'win32';

function which(cmd) {
  try {
    const out = execFileSync(isWin ? 'where.exe' : 'which', [cmd], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

// How each agent is started. The prompt goes in on stdin, never on the command line.
// Claude Code may edit files in the folder but not run commands; Codex runs in its workspace sandbox.
const KINDS = {
  claude: {
    name: 'Claude Code',
    locate() {
      const hit = which('claude').find((p) => !isWin || /\.exe$/i.test(p));
      return hit ? { cmd: hit, pre: [] } : null;
    },
    args: ['-p', '--permission-mode', 'acceptEdits'],
  },
  codex: {
    name: 'Codex',
    locate() {
      const hits = which('codex');
      if (!isWin) return hits[0] ? { cmd: hits[0], pre: [] } : null;
      const exe = hits.find((p) => /\.exe$/i.test(p));
      if (exe) return { cmd: exe, pre: [] };
      // npm installs a .cmd shim; run its JS entry with Electron's own Node instead of a shell
      for (const shim of hits) {
        const js = path.join(path.dirname(shim), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
        if (fs.existsSync(js)) return { cmd: process.execPath, pre: [js], node: true };
      }
      return null;
    },
    args: ['exec', '-s', 'workspace-write', '--skip-git-repo-check'],
  },
};

let found = null;
function available() {
  if (!found) {
    found = {};
    for (const [id, k] of Object.entries(KINDS)) {
      const loc = k.locate();
      if (loc) found[id] = loc;
    }
  }
  return Object.keys(found).map((id) => ({ id, name: KINDS[id].name }));
}

let child = null;

function ask(root, id, prompt, onExit) {
  available();
  const loc = found[id];
  if (!loc) return { error: KINDS[id] ? KINDS[id].name + ' is not installed.' : 'Unknown agent.' };
  if (child) return { error: 'An agent is already running.' };
  const env = { ...process.env };
  if (loc.node) env.ELECTRON_RUN_AS_NODE = '1';
  let err = '';
  let out = '';
  try {
    child = spawn(loc.cmd, [...loc.pre, ...KINDS[id].args], { cwd: root, env, windowsHide: true });
  } catch (e) {
    child = null;
    return { error: e.message };
  }
  const started = Date.now();
  child.stdout.on('data', (d) => { out = (out + d).slice(-4000); });
  child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
  child.on('error', (e) => { err += e.message; });
  child.on('close', (code) => {
    child = null;
    onExit({ code, ms: Date.now() - started, out: out.trim(), err: err.trim() });
  });
  child.stdin.end(prompt);
  return { ok: true, name: KINDS[id].name };
}

function stop() {
  if (!child) return;
  if (isWin) {
    try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* already gone */ }
  } else child.kill('SIGTERM');
}

module.exports = { available, ask, stop };
