// Agent adapters. Each one finds the newest session log an agent keeps for a folder and turns
// its lines into plain events: prompt, step, result, say, turn-start, turn-end.
// Agents without a readable log are still covered: the renderer infers turns from file changes.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');

const HOME = os.homedir();
const same = (a, b) => a && b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const firstLine = (s, n = 72) => {
  const l = String(s || '').split('\n').find((x) => x.trim()) || '';
  return l.length > n ? l.slice(0, n - 1) + '…' : l;
};
const lineCount = (s) => (s ? String(s).split('\n').length : 0);
const shortText = (s, n = 6) => {
  const lines = String(s || '').replace(/\r/g, '').trimEnd().split('\n');
  return lines.slice(-n).join('\n').slice(-600);
};

// "cd <dir> && npm test" -> "npm test": the folder is already known
const stripCd = (cmd) => String(cmd || '').replace(/^\s*cd\s+("[^"]*"|'[^']*'|\S+)\s*(&&|;)\s*/, '');

function relTo(root, p) {
  if (!p) return '';
  const abs = path.resolve(root, p);
  const rel = path.relative(root, abs);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : path.basename(abs);
}

/* ---------------- Claude Code ---------------- */

const claude = {
  id: 'claude',
  name: 'Claude Code',
  async find(root) {
    const dir = path.join(HOME, '.claude', 'projects', path.resolve(root).replace(/[^a-zA-Z0-9]/g, '-'));
    let files;
    try { files = await fsp.readdir(dir); } catch { return null; }
    let best = null;
    for (const f of files.filter((x) => x.endsWith('.jsonl'))) {
      const st = await fsp.stat(path.join(dir, f)).catch(() => null);
      if (st && (!best || st.mtimeMs > best.mtime)) best = { file: path.join(dir, f), mtime: st.mtimeMs };
    }
    return best;
  },
  parse(o, root) {
    const ev = [];
    if (o.isSidechain || o.isMeta) return ev;
    const c = o.message && o.message.content;
    if (o.type === 'user') {
      const items = typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : [];
      for (const it of items) {
        if (it.type === 'text' && it.text && !/^\s*</.test(it.text) && !o.toolUseResult) {
          ev.push({ kind: 'prompt', text: it.text.trim() });
        } else if (it.type === 'tool_result') {
          const text = typeof it.content === 'string' ? it.content : (it.content || []).map((x) => x.text || '').join('\n');
          ev.push({ kind: 'result', id: it.tool_use_id, error: !!it.is_error, text: shortText(text) });
        }
      }
    } else if (o.type === 'assistant' && Array.isArray(c)) {
      for (const it of c) {
        if (it.type === 'tool_use') ev.push({ kind: 'step', id: it.id, ...claudeStep(it.name, it.input || {}, root) });
        else if (it.type === 'text' && it.text.trim()) ev.push({ kind: 'say', text: it.text.trim() });
      }
      if (o.message.stop_reason === 'end_turn') ev.push({ kind: 'turn-end' });
    }
    return ev;
  },
};

function claudeStep(name, input, root) {
  const file = input.file_path || input.notebook_path || input.path;
  switch (name) {
    case 'Read': return { verb: 'Read', target: relTo(root, file), file: file && path.resolve(root, file) };
    case 'Edit': return { verb: 'Edit', target: relTo(root, file), file: path.resolve(root, file), add: lineCount(input.new_string), del: lineCount(input.old_string) };
    case 'MultiEdit': {
      const e = input.edits || [];
      return { verb: 'Edit', target: relTo(root, file), file: path.resolve(root, file), add: e.reduce((s, x) => s + lineCount(x.new_string), 0), del: e.reduce((s, x) => s + lineCount(x.old_string), 0) };
    }
    case 'Write': return { verb: 'Write', target: relTo(root, file), file: path.resolve(root, file), add: lineCount(input.content) };
    case 'NotebookEdit': return { verb: 'Edit', target: relTo(root, file), file: path.resolve(root, file) };
    case 'Bash': case 'PowerShell': return { verb: 'Ran', target: firstLine(stripCd(input.command)) };
    case 'Grep': case 'Glob': return { verb: 'Searched', target: firstLine(input.pattern, 48) };
    case 'WebFetch': case 'WebSearch': return { verb: 'Looked up', target: firstLine(input.url || input.query, 48) };
    case 'Agent': case 'Task': return { verb: 'Delegated', target: firstLine(input.description, 48) };
    default:
      if (/^mcp__/.test(name)) return { verb: 'Used', target: name.split('__').pop().replace(/_/g, ' ') };
      return { verb: name.replace(/([a-z])([A-Z])/g, '$1 $2'), target: '' };
  }
}

/* ---------------- Codex CLI ---------------- */

const codex = {
  id: 'codex',
  name: 'Codex',
  async find(root) {
    const base = path.join(HOME, '.codex', 'sessions');
    const files = [];
    // only the last few days are searched; older sessions are not "live"
    for (let d = 0; d < 4; d++) {
      const t = new Date(Date.now() - d * 864e5);
      const dir = path.join(base, String(t.getFullYear()), String(t.getMonth() + 1).padStart(2, '0'), String(t.getDate()).padStart(2, '0'));
      const names = await fsp.readdir(dir).catch(() => []);
      for (const n of names) if (n.endsWith('.jsonl')) files.push(path.join(dir, n));
    }
    const stats = await Promise.all(files.map(async (f) => ({ file: f, mtime: (await fsp.stat(f).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
    stats.sort((a, b) => b.mtime - a.mtime);
    for (const s of stats.slice(0, 40)) {
      const head = await readHead(s.file, 64 * 1024);
      if (head.includes('guardian_review')) continue; // reviewer sub-threads, not the coding session
      const m = head.match(/"cwd":"((?:[^"\\]|\\.)*)"/);
      if (m && same(JSON.parse('"' + m[1] + '"'), root)) return s;
    }
    return null;
  },
  parse(o, root) {
    const ev = [];
    const p = o.payload || {};
    if (o.type === 'event_msg') {
      if (p.type === 'task_started') ev.push({ kind: 'turn-start' });
      if (p.type === 'task_complete') {
        if (p.last_agent_message) ev.push({ kind: 'say', text: String(p.last_agent_message).trim() });
        ev.push({ kind: 'turn-end' });
      }
    } else if (o.type === 'response_item') {
      if (p.type === 'message' && p.role === 'user') {
        const text = (p.content || []).filter((x) => x.type === 'input_text').map((x) => x.text).join('\n').trim();
        if (text && !/^\s*[#<]/.test(text)) ev.push({ kind: 'prompt', text });
      } else if ((p.type === 'function_call' || p.type === 'custom_tool_call') && p.name) {
        ev.push({ kind: 'step', id: p.call_id, ...codexStep(p, root) });
      } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
        const out = typeof p.output === 'string' ? p.output : (p.output || []).map((x) => x.text || '').join('\n');
        ev.push({ kind: 'result', id: p.call_id, error: /exit_code"?:\s*[1-9]/.test(out), text: shortText(out) });
      }
    }
    return ev;
  },
};

function codexStep(p, root) {
  let args = {};
  try { args = typeof p.arguments === 'string' ? JSON.parse(p.arguments) : p.arguments || {}; } catch { /* encrypted or free text */ }
  const input = typeof p.input === 'string' ? p.input : '';
  const patch = input || args.input || args.patch || '';
  if (p.name === 'apply_patch' || /\*\*\* (Update|Add) File:/.test(patch)) {
    const file = (patch.match(/\*\*\* (?:Update|Add) File: (.+)/) || [])[1];
    const add = (patch.match(/^\+(?!\+\+)/gm) || []).length;
    const del = (patch.match(/^-(?!--)/gm) || []).length;
    return { verb: 'Edit', target: relTo(root, file && file.trim()), file: file && path.resolve(root, file.trim()), add, del };
  }
  if (/^(shell|exec_command|local_shell|container\.exec)$/.test(p.name)) {
    const cmd = Array.isArray(args.command) ? args.command.slice(-1)[0] : args.command || args.cmd;
    return { verb: 'Ran', target: firstLine(stripCd(cmd)) };
  }
  if (p.name === 'exec') return { verb: 'Ran', target: 'script' };
  return { verb: 'Used', target: p.name.replace(/_/g, ' ') };
}

async function readHead(file, bytes) {
  const fh = await fsp.open(file, 'r').catch(() => null);
  if (!fh) return '';
  const buf = Buffer.alloc(bytes);
  const { bytesRead } = await fh.read(buf, 0, bytes, 0);
  await fh.close();
  return buf.slice(0, bytesRead).toString('utf8');
}

const ADAPTERS = [claude, codex];

/* ---------------- tailing ---------------- */

class AgentWatch {
  constructor(root, send) {
    this.root = root;
    this.send = send;
    this.cur = null; // { adapter, file, offset, partial }
    this.timer = null;
    this.scanTimer = null;
    this.stopped = false;
  }

  async start() {
    await this.scan();
    this.timer = setInterval(() => this.poll(), 600);
    this.scanTimer = setInterval(() => this.scan(), 5000);
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    clearInterval(this.scanTimer);
  }

  // pick the adapter whose newest session for this folder was written to most recently
  async scan() {
    const found = (await Promise.all(ADAPTERS.map(async (a) => ({ a, hit: await a.find(this.root).catch(() => null) })))).filter((x) => x.hit);
    found.sort((x, y) => y.hit.mtime - x.hit.mtime);
    const top = found[0];
    if (this.stopped) return;
    if (!top) {
      if (this.cur !== null || this.announced !== 'files') { this.cur = null; this.announced = 'files'; this.send({ kind: 'agent', id: 'files', name: 'Files' }); }
      return;
    }
    if (this.cur && this.cur.file === top.hit.file) return;
    this.cur = { adapter: top.a, file: top.hit.file, offset: 0, partial: '' };
    this.announced = top.a.id;
    this.send({ kind: 'agent', id: top.a.id, name: top.a.name });
    await this.backfill();
  }

  // send only the last turn of an existing session, marked as history
  async backfill() {
    const text = await fsp.readFile(this.cur.file, 'utf8').catch(() => '');
    this.cur.offset = Buffer.byteLength(text, 'utf8');
    const lines = text.split('\n');
    this.cur.partial = text.endsWith('\n') ? '' : lines.pop();
    const all = [];
    for (const l of lines) all.push(...this.parseLine(l));
    let from = 0;
    for (let i = all.length - 1; i >= 0; i--) if (all[i].kind === 'prompt') { from = i; break; }
    const tail = all.slice(from);
    const open = tail.length && tail[tail.length - 1].kind !== 'turn-end';
    // a session Pebble just started is still running: show it live, not as finished history
    if (open && this.expecting && Date.now() - this.expecting < 60000) {
      this.expecting = 0;
      this.send({ kind: 'live', events: tail });
      return;
    }
    if (open) tail.push({ kind: 'turn-end', quiet: true });
    this.send({ kind: 'history', events: tail });
  }

  parseLine(l) {
    if (!l.trim()) return [];
    let o;
    try { o = JSON.parse(l); } catch { return []; }
    try { return this.cur.adapter.parse(o, this.root); } catch { return []; }
  }

  async poll() {
    const c = this.cur;
    if (!c || this.busy) return;
    this.busy = true;
    try {
      const st = await fsp.stat(c.file);
      if (st.size < c.offset) { c.offset = 0; c.partial = ''; }
      if (st.size > c.offset) {
        const fh = await fsp.open(c.file, 'r');
        const buf = Buffer.alloc(st.size - c.offset);
        await fh.read(buf, 0, buf.length, c.offset);
        await fh.close();
        c.offset = st.size;
        const text = c.partial + buf.toString('utf8');
        const lines = text.split('\n');
        c.partial = lines.pop();
        const events = [];
        for (const l of lines) events.push(...this.parseLine(l));
        if (events.length && this.cur === c) this.send({ kind: 'live', events });
      }
    } catch { /* file rotated or gone; next scan picks a new one */ }
    this.busy = false;
  }
}

module.exports = { AgentWatch, relTo };
