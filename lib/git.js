// Thin wrapper over the git CLI. Every call runs in the opened folder; null means "not a repo".
const { execFile } = require('child_process');
const fs = require('fs/promises');
const path = require('path');

function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: stdout, err: (stderr || (err && err.message) || '').trim(), missing: err && err.code === 'ENOENT' });
    });
  });
}

async function topLevel(cwd) {
  const r = await git(cwd, ['rev-parse', '--show-toplevel']);
  return r.ok ? path.normalize(r.out.trim()) : null;
}

// HEAD version of a file: string, '' when the file is new, null outside a repo
async function headContent(file) {
  const dir = path.dirname(file);
  const top = await topLevel(dir).catch(() => null);
  if (!top) return null;
  const rel = path.relative(top, file).split(path.sep).join('/');
  const r = await git(top, ['show', 'HEAD:' + rel]);
  return r.ok ? r.out : '';
}

async function countLines(file) {
  try {
    const t = await fs.readFile(file, 'utf8');
    return t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0;
  } catch {
    return 0;
  }
}

async function status(root) {
  const top = await topLevel(root);
  if (!top) return { repo: false };
  const st = await git(top, ['status', '--porcelain=v1', '-b', '-uall']);
  const lines = st.out.split('\n').filter(Boolean);
  const head = (lines.shift() || '').replace(/^## /, '');
  const branch = head.split('...')[0].replace(/^No commits yet on /, '');
  const ahead = +((head.match(/ahead (\d+)/) || [])[1] || 0);
  const behind = +((head.match(/behind (\d+)/) || [])[1] || 0);
  const upstream = head.includes('...');

  const num = await git(top, ['diff', '--numstat', 'HEAD']);
  const counts = {};
  for (const l of num.out.split('\n').filter(Boolean)) {
    const [a, d, ...p] = l.split('\t');
    counts[p.join('\t')] = { add: a === '-' ? 0 : +a, del: d === '-' ? 0 : +d };
  }
  const files = [];
  for (const l of lines) {
    const code = l.slice(0, 2);
    let rel = l.slice(3);
    if (rel.includes(' -> ')) rel = rel.split(' -> ')[1];
    rel = rel.replace(/^"|"$/g, '');
    const abs = path.join(top, rel);
    let c = counts[rel];
    if (!c) c = code === '??' ? { add: await countLines(abs), del: 0 } : { add: 0, del: 0 };
    files.push({ rel, path: abs, code: code.trim(), ...c });
  }
  const remote = (await git(top, ['remote'])).out.split('\n').filter(Boolean)[0] || null;
  return { repo: true, top, branch, ahead, behind, upstream, remote, files };
}

async function commitAndPush(root, message) {
  const top = await topLevel(root);
  if (!top) return { error: 'This folder is not a git repository.' };
  let r = await git(top, ['add', '-A']);
  if (!r.ok) return { error: r.err };
  r = await git(top, ['commit', '-m', message]);
  if (!r.ok) return { error: /nothing to commit/.test(r.out + r.err) ? 'Nothing to commit.' : r.err.split('\n').pop() };
  const s = await status(top);
  if (!s.remote) return { ok: true, pushed: false, note: 'Committed. No remote to push to.' };
  r = await git(top, s.upstream ? ['push'] : ['push', '-u', s.remote, 'HEAD']);
  if (!r.ok) return { ok: true, pushed: false, note: 'Committed, push failed: ' + r.err.split('\n').pop() };
  return { ok: true, pushed: true, note: 'Pushed to ' + s.remote + '/' + s.branch };
}

module.exports = { headContent, status, commitAndPush };
