// Browser-only stand-in for the Electron bridge, used by the preview server. It replays one
// agent turn through the same events the real app receives. Not used inside Electron.
(function () {
  if (window.pebble) return;
  const L = {};
  const on = (k) => (fn) => (L[k] = fn);
  const emit = (k, d) => L[k] && L[k](d);
  const FILE = 'C:\\work\\rates\\src\\rates.js';
  const HEAD = [
    "import { get } from './http.js';",
    '',
    "const BASE = 'https://api.frankfurter.app';",
    '',
    "export async function fetchRates(base = 'EUR') {",
    '  const res = await get(`${BASE}/latest?from=${base}`);',
    "  if (!res.ok) throw new Error('rates ' + res.status);",
    '  const body = await res.json();',
    '  return body.rates;',
    '}',
    '',
    'export function convert(amount, rate) {',
    '  return Math.round(amount * rate * 100) / 100;',
    '}',
    '',
  ];
  let disk = HEAD.join('\n');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function script() {
    await wait(600);
    emit('agent', { kind: 'agent', id: 'claude', name: 'Claude Code' });
    emit('agent', { kind: 'live', events: [{ kind: 'prompt', text: 'Cache rates for 10 minutes so the converter stops calling the API on every request.' }] });
    await wait(700);
    emit('agent', { kind: 'live', events: [{ kind: 'step', id: 'a', verb: 'Read', target: 'src/rates.js', file: FILE }] });
    await wait(900);
    emit('agent', { kind: 'live', events: [{ kind: 'step', id: 'b', verb: 'Edit', target: 'src/rates.js', file: FILE, add: 7, del: 4 }] });
    const lines = disk.split('\n');
    lines.splice(5, 4,
      '  const hit = cache.get(base);',
      '  if (hit && Date.now() - hit.at < TEN_MIN) return hit.rates;',
      '  const res = await get(`${BASE}/latest?from=${base}`);',
      '  if (!res.ok) throw new Error(`rates ${res.status}`);',
      '  const { rates } = await res.json();',
      '  cache.set(base, { rates, at: Date.now() });',
      '  return rates;');
    disk = lines.join('\n');
    emit('fs', { path: FILE, content: disk });
    await wait(1100);
    emit('agent', { kind: 'live', events: [{ kind: 'step', id: 'c', verb: 'Ran', target: 'npm test' }] });
    await wait(900);
    emit('agent', { kind: 'live', events: [{ kind: 'result', id: 'c', error: true, text: 'ReferenceError: cache is not defined\n    at fetchRates (src/rates.js:6)' }] });
    await wait(700);
    emit('agent', { kind: 'live', events: [{ kind: 'step', id: 'd', verb: 'Edit', target: 'src/rates.js', file: FILE, add: 2 }] });
    const l2 = disk.split('\n');
    l2.splice(3, 0, 'const TEN_MIN = 10 * 60 * 1000;', 'const cache = new Map();');
    disk = l2.join('\n');
    emit('fs', { path: FILE, content: disk });
    await wait(900);
    emit('agent', { kind: 'live', events: [{ kind: 'step', id: 'e', verb: 'Ran', target: 'npm test' }] });
    await wait(800);
    emit('agent', { kind: 'live', events: [{ kind: 'result', id: 'e', error: false, text: 'rates  3 passed (212 ms)' }, { kind: 'say', text: 'Rates are cached per base currency for 10 minutes. Tests pass.' }, { kind: 'turn-end' }] });
  }

  window.PebbleStub = {
    open: async () => [{ path: FILE, content: disk }],
    openFolder: async () => 'C:\\work\\rates',
    setFolder: async (d) => d,
    read: async (p) => ({ path: p, content: p === FILE ? disk : null }),
    save: async ({ filePath, name, content }) => { if (filePath === FILE) disk = content; return { path: filePath || 'C:\\work\\rates\\' + name }; },
    askUnsaved: async () => (confirm('Discard changes?') ? 'discard' : 'cancel'),
    setTheme: async () => {},
    close: async () => {},
    run: async () => { setTimeout(() => emit('exit', { code: 0, ms: 61 }), 300); return { ok: true }; },
    stop: async () => {},
    gitHead: async (p) => (p === FILE ? HEAD.join('\n') : null),
    gitStatus: async () => ({ repo: true, branch: 'main', ahead: 1, behind: 0, upstream: true, remote: 'origin', files: disk === HEAD.join('\n') ? [] : [{ rel: 'src/rates.js', path: FILE, code: 'M', add: 9, del: 4 }, { rel: 'test/rates.test.js', path: 'C:\\work\\rates\\test\\rates.test.js', code: '??', add: 6, del: 0 }] }),
    gitCommit: async () => { await wait(800); return { ok: true, pushed: true, note: 'Pushed to origin/main' }; },
    agents: async () => [{ id: 'claude', name: 'Claude Code' }, { id: 'codex', name: 'Codex' }],
    ask: async (id) => { setTimeout(() => emit('done', { code: 0, out: 'Done.' }), 1500); return { ok: true, name: id === 'codex' ? 'Codex' : 'Claude Code' }; },
    stopAgent: async () => emit('done', { code: 1, err: 'Stopped.' }),
    // the browser preview has no parser process; flag the one demo mistake
    checkSyntax: async ({ code }) => {
      const lines = code.split('\n');
      const i = lines.findIndex((l) => /=\s*;/.test(l));
      return i < 0 ? null : { line: i, col: lines[i].search(/;\s*$/), width: 1, message: "Unexpected token ';'" };
    },
    onAgentDone: on('done'),
    onRunData: on('data'),
    onRunExit: on('exit'),
    onCloseRequest: on('close'),
    onFileChange: on('fs'),
    onAgent: (fn) => { L.agent = fn; },
  };
  window.addEventListener('load', () => {
    if (location.hash === '#demo') document.getElementById('empty-open').click(), script();
  });
})();
