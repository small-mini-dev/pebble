// Finds the first syntax error in a buffer: { line, col, message } (0-based line and column) or null.
// JavaScript uses Node's own parser (`node --check`), Python uses `ast.parse` when Python is installed.
const { execFile, execFileSync } = require('child_process');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');

const dir = path.join(os.tmpdir(), 'pebble-check-' + process.pid);
let seq = 0;

function run(cmd, args, opts, input) {
  return new Promise((resolve) => {
    const p = execFile(cmd, args, { windowsHide: true, timeout: 8000, maxBuffer: 1 << 20, ...opts }, (error, stdout, stderr) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: String(stdout), stderr: String(stderr), spawnFailed: error && error.code === 'ENOENT' }));
    if (input != null) p.stdin.end(input);
  });
}

const looksLikeModule = (code) => /^\s*(import\s+[\w{*'"]|export\s)/m.test(code);

async function checkJs(code, dotExt) {
  const ext = String(dotExt || '').replace(/^\./, '');
  await fs.mkdir(dir, { recursive: true });
  const kind = ext === 'mjs' || (ext !== 'cjs' && looksLikeModule(code)) ? '.mjs' : '.cjs';
  const file = path.join(dir, 'b' + (seq++ % 4) + kind);
  await fs.writeFile(file, code);
  const r = await run(process.execPath, ['--check', file], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  if (r.code === 0) return null;
  // stderr: "<file>:LINE\n<source line>\n<spaces>^^^\n\nSyntaxError: message\n    at ..."
  const lines = r.stderr.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(file + ':'));
  const msg = lines.find((l) => /^\w*Error: /.test(l));
  if (at < 0 || !msg) return null;
  const line = parseInt(lines[at].slice(file.length + 1), 10) - 1;
  const caret = lines[at + 2] || '';
  const col = Math.max(0, caret.indexOf('^'));
  const width = (caret.match(/\^+/) || ['^'])[0].length;
  return { line, col, width, message: msg.replace(/^\w*Error: /, '') };
}

let python;
function pythonCmd() {
  if (python !== undefined) return python;
  python = null;
  for (const c of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
    try {
      const v = execFileSync(c, ['--version'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000 });
      if (/Python 3/.test(v)) { python = c; break; }
    } catch { /* not this one */ }
  }
  return python;
}

const PY = 'import ast,sys,json\ntry:\n ast.parse(sys.stdin.read())\nexcept SyntaxError as e:\n print(json.dumps([e.lineno or 1,(e.offset or 1),e.msg]))';

async function checkPy(code) {
  const py = pythonCmd();
  if (!py) return null;
  const r = await run(py, ['-I', '-c', PY], { env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }, code);
  const out = r.stdout.trim();
  if (!out) return null;
  const [line, offset, message] = JSON.parse(out);
  return { line: line - 1, col: Math.max(0, offset - 1), width: 1, message };
}

async function check({ code, lang, ext }) {
  if (!code || code.length > 500000) return null;
  try {
    if (lang === 'js') return await checkJs(code, ext);
    if (lang === 'py') return await checkPy(code);
  } catch {
    return null;
  }
  return null;
}

module.exports = { check, pythonCmd, cleanup: () => fs.rm(dir, { recursive: true, force: true }).catch(() => {}) };
