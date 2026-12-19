(function () {
  const $ = (id) => document.getElementById(id);
  const api = window.pebble || window.PebbleStub;

  const el = {
    tabs: $('tabs'), run: $('btn-run'), editor: $('editor'), empty: $('empty'), loading: $('loading'),
    input: $('input'), hl: $('hl'), marks: $('marks'), layer: $('layer'), gutter: $('gutter'), gmarks: $('gmarks'), band: $('band'),
    pop: $('pop'), output: $('output'), outBody: $('out-body'), outState: $('out-state'),
    pos: $('st-pos'), diff: $('st-diff'), lang: $('st-lang'), toast: $('toast'), consoleBtn: $('btn-console'),
    side: $('side'), agentBtn: $('btn-agent'), gitBtn: $('btn-git'),
    log: $('log'), agentName: $('agent-name'), agentState: $('agent-state'), scrub: $('scrub'), scrubBox: $('scrub-box'), agentEmpty: $('agent-empty'),
    ask: $('ask'), prompt: $('prompt'), askAgent: $('ask-agent'), askSend: $('ask-send'), stErr: $('st-err'),
    files: $('files'), gitHead: $('git-head'), gitState: $('git-state'), commit: $('commit'), msg: $('msg'), push: $('push'), gitEmpty: $('git-empty'),
  };

  const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
  const INDENT = '  ';
  const PAD = 16; // top padding of the code, matches .hl/#input
  const sep = (p) => p.replace(/\\/g, '/');
  const baseName = (p) => p.split(/[\\/]/).pop();

  let tabs = [];
  let active = null;
  let nextId = 1;
  let untitled = 1;
  let running = false;
  let lineCount = 0;
  let frame = 0;
  let caretLine = 0;

  let root = null;
  const disk = new Map(); // path -> last content seen on disk
  let agentInfo = { id: 'files', name: 'Files' };
  let turn = null;
  let preview = null; // { k } while scrubbing back in time
  const arriving = new Map(); // path -> Set of line indices that just appeared

  /* ================= diff ================= */

  function diffLines(aText, bText) {
    const a = aText.split('\n');
    const b = bText.split('\n');
    let s = 0;
    while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let ea = a.length;
    let eb = b.length;
    while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
    const A = a.slice(s, ea);
    const B = b.slice(s, eb);
    const added = new Set();
    const removed = [];
    if (A.length * B.length > 4e6) {
      for (let j = 0; j < B.length; j++) added.add(s + j);
      if (A.length) removed.push({ at: s, lines: A });
      return { added, removed };
    }
    const n = A.length;
    const m = B.length;
    const dp = new Array(n + 1);
    for (let i = 0; i <= n; i++) dp[i] = new Uint32Array(m + 1);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0;
    let j = 0;
    let run = null;
    const flush = () => { if (run) { removed.push(run); run = null; } };
    while (i < n || j < m) {
      if (i < n && j < m && A[i] === B[j]) { flush(); i++; j++; }
      else if (j >= m || (i < n && dp[i + 1][j] >= dp[i][j + 1])) { if (!run) run = { at: s + j, lines: [] }; run.lines.push(A[i]); i++; }
      else { flush(); added.add(s + j); j++; }
    }
    flush();
    return { added, removed };
  }

  /* ================= tabs ================= */

  function makeTab({ name, path = null, content = '' }) {
    const t = { id: nextId++, name, path, content, saved: content, sel: [0, 0], scroll: [0, 0], head: undefined, ...Hl.langOf(name) };
    if (path) {
      disk.set(path, content);
      api.gitHead(path).then((h) => { t.head = h; if (t.id === active) paint(); });
    }
    return t;
  }

  function current() { return tabs.find((t) => t.id === active) || null; }

  function addTab(tab) {
    tabs.push(tab);
    activate(tab.id);
  }

  async function openPath(p) {
    const found = tabs.find((t) => t.path && sep(t.path).toLowerCase() === sep(p).toLowerCase());
    if (found) { activate(found.id); return found; }
    const r = await api.read(p);
    if (r.content == null) { toast(baseName(p) + (r.content === null ? ' no longer exists.' : ' cannot be shown.')); return null; }
    const t = makeTab({ name: baseName(p), path: p, content: r.content });
    addTab(t);
    return t;
  }

  function activate(id) {
    endPreview(false);
    stash();
    active = id;
    const t = current();
    renderTabs();
    closePop();
    if (!t) return showView('empty');
    showView('editor');
    el.input.value = t.content;
    lineCount = -1;
    paint();
    el.input.setSelectionRange(t.sel[0], t.sel[1]);
    el.input.scrollTop = t.scroll[0];
    el.input.scrollLeft = t.scroll[1];
    syncScroll();
    caretMoved();
    el.input.focus({ preventScroll: true });
  }

  function stash() {
    const t = current();
    if (!t || preview) return;
    t.content = el.input.value;
    t.sel = [el.input.selectionStart, el.input.selectionEnd];
    t.scroll = [el.input.scrollTop, el.input.scrollLeft];
  }

  function renderTabs() {
    el.tabs.textContent = '';
    for (const t of tabs) {
      const tab = document.createElement('div');
      tab.className = 'tab' + (t.content !== t.saved ? ' dirty' : '');
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(t.id === active));
      tab.tabIndex = t.id === active ? 0 : -1;
      tab.title = t.path || t.name;
      tab.dataset.id = t.id;

      const name = document.createElement('span');
      name.className = 'tab-name';
      name.textContent = t.name;

      const x = document.createElement('button');
      x.className = 'tab-x';
      x.tabIndex = -1;
      x.setAttribute('aria-label', 'Close ' + t.name);
      x.innerHTML = '<svg aria-hidden="true"><use href="#i-close"/></svg>';
      x.addEventListener('click', (e) => { e.stopPropagation(); closeTab(t.id); });

      tab.append(name, x);
      tab.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } });
      tab.addEventListener('click', () => t.id !== active && activate(t.id));
      tab.addEventListener('keydown', (e) => {
        const i = tabs.findIndex((x) => x.id === t.id);
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
          activate(n.id);
          el.tabs.querySelector('[data-id="' + n.id + '"]').focus();
        } else if (e.key === 'Delete') closeTab(t.id);
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.input.focus(); }
      });
      el.tabs.append(tab);
    }
    const sel = el.tabs.querySelector('[aria-selected="true"]');
    if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    updateRun();
  }

  function markDirty() {
    const t = current();
    if (!t) return;
    const node = el.tabs.querySelector('[data-id="' + t.id + '"]');
    if (node) node.classList.toggle('dirty', t.content !== t.saved);
  }

  async function closeTab(id) {
    stash();
    const t = tabs.find((x) => x.id === id);
    if (!t) return;
    if (t.content !== t.saved) {
      const choice = await api.askUnsaved([t.name]);
      if (choice === 'cancel') return;
      if (choice === 'save' && !(await saveTab(t))) return;
    }
    const i = tabs.indexOf(t);
    tabs.splice(i, 1);
    if (active === id) {
      active = null;
      const n = tabs[Math.min(i, tabs.length - 1)];
      if (n) activate(n.id); else { renderTabs(); showView('empty'); }
    } else renderTabs();
  }

  /* ================= views ================= */

  function showView(name) {
    el.empty.hidden = name !== 'empty';
    el.editor.hidden = name !== 'editor';
    el.loading.hidden = name !== 'loading';
    if (name !== 'editor') { el.pos.textContent = ''; el.lang.textContent = ''; el.diff.textContent = ''; }
  }

  /* ================= painting ================= */

  // split highlighted HTML into one chunk per line; spans never nest, so a span that
  // crosses a newline is closed and reopened
  function rows(html) {
    const out = [];
    let line = '';
    let open = null;
    for (let i = 0; i < html.length; i++) {
      const ch = html[i];
      if (ch === '<') {
        const end = html.indexOf('>', i);
        const tag = html.slice(i, end + 1);
        open = tag[1] === '/' ? null : tag;
        line += tag;
        i = end;
      } else if (ch === '\n') {
        out.push(open ? line + '</span>' : line);
        line = open || '';
      } else line += ch;
    }
    out.push(line);
    return out;
  }

  function lineHeight() { return parseFloat(getComputedStyle(el.hl).lineHeight) || 22; }

  function shownText() { return el.input.value; }

  function paint() {
    const t = current();
    if (!t) return;
    const text = shownText();
    const html = Hl.highlight(text, text.length > 300000 ? null : t.lang);
    const parts = rows(html);
    const fresh = t.path && arriving.get(t.path);
    el.hl.innerHTML = parts.map((r, i) => '<span class="r' + (fresh && fresh.has(i) ? ' in' : '') + '">' + r + '</span>').join('\n') + '\n';
    if (fresh) {
      let n = 0;
      el.hl.querySelectorAll('.r.in').forEach((r) => r.style.setProperty('--d', Math.min(n++ * 45, 1400) + 'ms'));
      arriving.delete(t.path);
    }
    if (parts.length !== lineCount) {
      lineCount = parts.length;
      let g = '';
      for (let i = 1; i <= lineCount; i++) g += '<div>' + i + '</div>';
      el.gutter.innerHTML = g;
      el.gutter.children[caretLine] && el.gutter.children[caretLine].classList.add('on');
    }
    el.lang.textContent = t.label;
    decorate(t, text, fresh);
    drawCrack(t, text);
    lintSoon(t, text);
  }

  /* ================= syntax errors: a crack under the bad token ================= */

  const CHECKED = { js: 1, py: 1, json: 1 };
  let lintTimer = 0;
  let lintSeq = 0;
  let charW = 0;

  function charWidth() {
    if (!charW) {
      const s = document.createElement('span');
      s.textContent = 'x'.repeat(100);
      s.style.position = 'absolute';
      s.style.visibility = 'hidden';
      el.hl.append(s);
      charW = s.getBoundingClientRect().width / 100 || 8;
      s.remove();
    }
    return charW;
  }
  if (document.fonts) document.fonts.ready.then(() => { charW = 0; if (current()) paint(); });

  // visual column, counting a tab as two (tab-size: 2)
  const visCol = (line, col) => { let v = 0; for (let i = 0; i < col && i < line.length; i++) v += line[i] === '\t' ? 2 - (v % 2) : 1; return v; };

  function jsonError(text) {
    if (!text.trim()) return null;
    try { JSON.parse(text); return null; } catch (e) {
      const m = /position (\d+)/.exec(e.message);
      const at = m ? +m[1] : text.length;
      const before = text.slice(0, at);
      const line = before.split('\n').length - 1;
      return { line, col: at - before.lastIndexOf('\n') - 1, width: 1, message: e.message.replace(/ in JSON at position \d+.*$/, '').replace(/^JSON\.parse: /, '') };
    }
  }

  function lintSoon(t, text) {
    clearTimeout(lintTimer);
    if (!CHECKED[t.lang]) { if (t.err) { t.err = null; drawCrack(t, text); } return; }
    if (t.errFor === text) return;
    lintTimer = setTimeout(async () => {
      const my = ++lintSeq;
      const err = t.lang === 'json' ? jsonError(text) : await api.checkSyntax({ code: text, lang: t.lang, ext: t.ext }).catch(() => null);
      if (my !== lintSeq || current() !== t || shownText() !== text) return;
      t.err = err;
      t.errFor = text;
      drawCrack(t, text);
    }, 600);
  }

  function drawCrack(t, text) {
    el.marks.querySelectorAll('.crack, .crack-note').forEach((n) => n.remove());
    const kids = el.gutter.children;
    for (const k of el.gutter.querySelectorAll('.err')) k.classList.remove('err');
    const err = t.err;
    const lines = text.split('\n');
    if (!err || err.line >= lines.length) { el.stErr.hidden = true; return; }
    const lh = lineHeight();
    const cw = charWidth();
    const src = lines[err.line];
    const x0 = 4 + visCol(src, err.col) * cw;
    const top = PAD + err.line * lh;
    const crack = document.createElement('div');
    crack.className = 'crack';
    // a crack at least three characters long, centred on a one-character token, so it reads at a glance
    const span = Math.max(1, err.width || 1, /\w/.test(src[err.col] || '') ? (/^\w+/.exec(src.slice(err.col)) || [''])[0].length : 1);
    const pad = span < 3 ? (3 - span) / 2 : 0;
    crack.style.left = x0 - pad * cw + 'px';
    crack.style.top = top + lh - 5 + 'px';
    crack.style.width = (span + pad * 2) * cw + 'px';
    const note = document.createElement('div');
    note.className = 'crack-note';
    note.textContent = err.message;
    note.style.left = 4 + visCol(src, src.length) * cw + 24 + 'px';
    note.style.top = top + 2 + 'px';
    note.style.height = lh - 4 + 'px';
    el.marks.append(crack, note);
    if (kids[err.line]) kids[err.line].classList.add('err');
    el.stErr.hidden = false;
    el.stErr.textContent = 'Line ' + (err.line + 1) + ': ' + err.message;
    el.stErr.setAttribute('aria-label', 'Syntax error on line ' + (err.line + 1) + ': ' + err.message + '. Go to it');
  }

  el.stErr.addEventListener('click', () => {
    const t = current();
    if (!t || !t.err || preview) return;
    const lines = el.input.value.split('\n');
    let p = 0;
    for (let i = 0; i < t.err.line && i < lines.length; i++) p += lines[i].length + 1;
    p += Math.min(t.err.col, (lines[t.err.line] || '').length);
    el.input.focus();
    el.input.setSelectionRange(p, p);
    const lh = lineHeight();
    const y = PAD + t.err.line * lh;
    if (y < el.input.scrollTop || y > el.input.scrollTop + el.input.clientHeight - lh * 2) el.input.scrollTop = y - el.input.clientHeight / 3;
    syncScroll();
    caretMoved();
  });

  // raised = added since HEAD; wet = added during the agent's current turn; grooves = removed since HEAD
  function decorate(t, text, fresh) {
    const lh = lineHeight();
    const raised = typeof t.head === 'string' ? diffLines(t.head, text) : null;
    let wet = null;
    const base = turn && t.path ? turn.base.get(t.path) : undefined;
    if (preview) wet = diffLines(preview.from, text).added;
    else if (turn && !turn.settled && typeof base === 'string') wet = diffLines(base, text).added;

    const kind = (i) => (wet && wet.has(i) ? 'wet' : raised && raised.added.has(i) ? 'dry' : '');
    let html = '';
    let start = -1;
    let cls = '';
    const total = text.split('\n').length;
    for (let i = 0; i <= total; i++) {
      const k = i < total ? kind(i) : '';
      if (k !== cls) {
        if (cls) html += '<div class="mk ' + cls + '" data-a="' + start + '" data-n="' + (i - start) + '"></div>';
        cls = k;
        start = i;
      }
    }
    const grooves = raised ? raised.removed : [];
    for (const g of grooves) html += '<div class="groove" data-a="' + g.at + '"></div>';
    el.marks.innerHTML = html;
    el.marks.classList.toggle('drying', !!(turn && turn.dried && !preview));
    el.marks.querySelectorAll('.mk').forEach((m) => {
      m.style.top = PAD + +m.dataset.a * lh + 'px';
      m.style.height = +m.dataset.n * lh + 'px';
    });
    el.marks.querySelectorAll('.groove').forEach((m) => { m.style.top = PAD + +m.dataset.a * lh - 2 + 'px'; });

    // hand: the agent's latest line while it is writing
    if (turn && turn.live && fresh && fresh.size) {
      const last = Math.max(...fresh);
      const h = document.createElement('div');
      h.className = 'hand';
      h.style.top = PAD + last * lh + 'px';
      h.style.height = lh + 'px';
      el.marks.append(h);
    }

    // gutter marks: "+" for raised lines, a groove handle for removed runs
    const kids = el.gutter.children;
    for (let i = 0; i < kids.length; i++) {
      kids[i].classList.toggle('add', !!(raised && raised.added.has(i)) || !!(wet && wet.has(i)));
      kids[i].classList.toggle('wet', !!(wet && wet.has(i)));
    }
    el.gmarks.textContent = '';
    grooves.forEach((g, gi) => {
      const b = document.createElement('button');
      b.className = 'gh';
      b.textContent = '−' + g.lines.length;
      b.setAttribute('aria-label', g.lines.length + ' removed ' + (g.lines.length === 1 ? 'line' : 'lines') + ', show');
      b.style.top = PAD + g.at * lh - 9 + 'px';
      b.addEventListener('click', (e) => { e.stopPropagation(); openPop(g, gi); });
      el.gmarks.append(b);
    });

    const add = raised ? raised.added.size : 0;
    const del = grooves.reduce((s, g) => s + g.lines.length, 0);
    el.diff.textContent = preview ? 'Step ' + preview.k + ' of ' + turn.steps.length + ' · read only' : raised && (add || del) ? [add ? '+' + add : '', del ? '−' + del : ''].filter(Boolean).join(' ') : '';
  }

  function schedulePaint() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(paint);
  }

  function syncScroll() {
    const y = el.input.scrollTop;
    const x = el.input.scrollLeft;
    el.layer.style.transform = 'translate(' + -x + 'px,' + -y + 'px)';
    el.gutter.parentElement.style.transform = 'translateY(' + -y + 'px)';
    placeBand();
  }

  function caretMoved() {
    const v = el.input.value;
    const p = el.input.selectionStart;
    const before = v.slice(0, p);
    const line = before.split('\n').length - 1;
    const col = p - before.lastIndexOf('\n');
    el.pos.textContent = (line + 1) + ':' + col;
    if (line !== caretLine) {
      const prev = el.gutter.children[caretLine];
      if (prev) prev.classList.remove('on');
      caretLine = line;
    }
    const cur = el.gutter.children[line];
    if (cur) cur.classList.add('on');
    placeBand();
  }

  function placeBand() {
    el.band.style.transform = 'translateY(' + (PAD + caretLine * lineHeight() - el.input.scrollTop) + 'px)';
  }

  /* ================= removed-lines popover ================= */

  let popFor = null;
  function openPop(g) {
    popFor = g;
    const lh = lineHeight();
    el.pop.querySelector('pre').textContent = g.lines.join('\n');
    el.pop.hidden = false;
    el.pop.style.top = Math.max(8, PAD + g.at * lh - el.input.scrollTop + 6) + 'px';
    $('pop-restore').hidden = !!preview;
    $('pop-restore').focus();
  }
  function closePop() { el.pop.hidden = true; popFor = null; }
  $('pop-close').addEventListener('click', closePop);
  $('pop-restore').addEventListener('click', () => {
    if (!popFor) return;
    const v = el.input.value;
    const lines = v.split('\n');
    const at = Math.min(popFor.at, lines.length);
    const offset = lines.slice(0, at).join('\n').length + (at ? 1 : 0);
    el.input.focus();
    el.input.setSelectionRange(offset, offset);
    insert(popFor.lines.join('\n') + '\n');
    closePop();
  });
  document.addEventListener('mousedown', (e) => { if (!el.pop.hidden && !el.pop.contains(e.target) && !e.target.classList.contains('gh')) closePop(); });

  /* ================= editing ================= */

  function insert(text) {
    // execCommand keeps the native undo stack intact
    if (!document.execCommand('insertText', false, text)) {
      el.input.setRangeText(text, el.input.selectionStart, el.input.selectionEnd, 'end');
      onInput();
    }
  }

  function lineStart(v, p) { return v.lastIndexOf('\n', p - 1) + 1; }

  function indentSelection(outdent) {
    const v = el.input.value;
    const s = el.input.selectionStart;
    let e = el.input.selectionEnd;
    const start = lineStart(v, s);
    if (e > s && v[e - 1] === '\n') e--;
    let end = v.indexOf('\n', e);
    if (end === -1) end = v.length;
    const block = v.slice(start, end).split('\n');
    const changed = block.map((l) => (outdent ? l.replace(/^( {1,2}|\t)/, '') : INDENT + l));
    const firstDelta = changed[0].length - block[0].length;
    el.input.setSelectionRange(start, end);
    insert(changed.join('\n'));
    el.input.setSelectionRange(Math.max(start, s + firstDelta), start + changed.join('\n').length);
  }

  el.input.addEventListener('keydown', (e) => {
    if (preview) return;
    const v = el.input.value;
    const s = el.input.selectionStart;
    const end = el.input.selectionEnd;

    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (s !== end && v.slice(s, end).includes('\n')) indentSelection(e.shiftKey);
      else if (e.shiftKey) indentSelection(true);
      else insert(INDENT);
      return;
    }
    if (e.key === 'Escape') { if (!el.pop.hidden) closePop(); else el.input.blur(); return; }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const ls = lineStart(v, s);
      const lineText = v.slice(ls, s);
      const indent = lineText.match(/^\s*/)[0];
      const prevCh = v[s - 1];
      const nextCh = v[end];
      const opens = /[{[(]$/.test(lineText.trimEnd()) || (current() && current().lang === 'py' && /:\s*$/.test(lineText));
      if (opens && PAIRS[prevCh] === nextCh) {
        insert('\n' + indent + INDENT + '\n' + indent);
        const p = s + 1 + indent.length + INDENT.length;
        el.input.setSelectionRange(p, p);
      } else insert('\n' + indent + (opens ? INDENT : ''));
      return;
    }
    if (e.key === 'Backspace' && s === end && s > 0) {
      const ls = lineStart(v, s);
      if (/^ +$/.test(v.slice(ls, s)) && (s - ls) % 2 === 0) {
        e.preventDefault();
        el.input.setSelectionRange(s - 2, s);
        insert('');
        return;
      }
      if (PAIRS[v[s - 1]] && PAIRS[v[s - 1]] === v[s]) {
        e.preventDefault();
        el.input.setSelectionRange(s - 1, s + 1);
        insert('');
        return;
      }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (')]}"\'`'.includes(e.key) && s === end && v[s] === e.key) {
      const quote = '"\'`'.includes(e.key);
      if (!quote || v[s - 1] !== '\\') {
        e.preventDefault();
        el.input.setSelectionRange(s + 1, s + 1);
        caretMoved();
        return;
      }
    }
    if (PAIRS[e.key]) {
      const quote = '"\'`'.includes(e.key);
      if (s !== end) {
        e.preventDefault();
        insert(e.key + v.slice(s, end) + PAIRS[e.key]);
        el.input.setSelectionRange(s + 1, end + 1);
        return;
      }
      const after = v[s] || '';
      const beforeCh = v[s - 1] || '';
      if (/^[\s)\]},;:]?$/.test(after) && !(quote && /\w/.test(beforeCh))) {
        e.preventDefault();
        insert(e.key + PAIRS[e.key]);
        el.input.setSelectionRange(s + 1, s + 1);
      }
    }
  });

  function onInput() {
    const t = current();
    if (!t || preview) return;
    t.content = el.input.value;
    schedulePaint();
    markDirty();
    requestAnimationFrame(caretMoved);
  }
  el.input.addEventListener('input', onInput);
  el.input.addEventListener('scroll', () => { syncScroll(); if (!el.pop.hidden) closePop(); });
  ['keyup', 'click', 'select', 'focus'].forEach((ev) => el.input.addEventListener(ev, caretMoved));
  document.addEventListener('selectionchange', () => { if (document.activeElement === el.input) caretMoved(); });

  /* ================= files ================= */

  function newFile() {
    addTab(makeTab({ name: 'untitled-' + untitled++ + '.js' }));
  }

  async function openFiles() {
    const hadTab = !!current();
    stash();
    showView('loading');
    let files = [];
    try { files = await api.open(); } catch (err) { toast('Could not open: ' + err.message); }
    if (!files.length) return hadTab ? activate(active) : showView('empty');
    let last = null;
    for (const f of files) {
      if (f.error) { toast(baseName(f.path) + ': ' + f.error); continue; }
      const existing = tabs.find((t) => t.path === f.path);
      if (existing) { last = existing.id; continue; }
      const t = makeTab({ name: baseName(f.path), path: f.path, content: f.content.replace(/\r\n/g, '\n') });
      tabs.push(t);
      last = t.id;
    }
    if (last) activate(last); else if (hadTab) activate(active); else showView('empty');
  }

  async function openFolder() {
    const dir = await api.openFolder();
    if (dir) useFolder(dir);
  }

  function useFolder(dir) {
    root = dir;
    localStorage.setItem('pebble-folder', dir);
    turn = null;
    renderLog();
    refreshGit();
    document.title = baseName(dir) + ' · Pebble';
    if (el.side.hidden) showPane('agent');
  }

  async function saveTab(t, as = false) {
    if (t.id === active) stash();
    const res = await api.save({ filePath: as ? null : t.path, content: t.content, name: t.name });
    if (res.canceled) return false;
    if (res.error) { toast('Not saved. ' + res.error); return false; }
    const was = t.path;
    t.path = res.path;
    t.saved = t.content;
    disk.set(t.path, t.content);
    const name = baseName(res.path);
    if (name !== t.name) Object.assign(t, { name }, Hl.langOf(name));
    if (was !== t.path) api.gitHead(t.path).then((h) => { t.head = h; if (t.id === active) paint(); });
    renderTabs();
    if (t.id === active) paint();
    refreshGitSoon();
    return true;
  }

  /* ================= files changed on disk (agents, other tools) ================= */

  api.onFileChange(({ path, content }) => {
    const before = disk.get(path);
    if (before === content) return;
    disk.set(path, content);
    noteChange(path, before, content);
    refreshGitSoon();

    const t = tabs.find((x) => x.path && sep(x.path).toLowerCase() === sep(path).toLowerCase());
    if (!t) return;
    if (content === null) { toast(t.name + ' was deleted on disk.'); return; }
    if (t.content !== t.saved) { toast(t.name + ' changed on disk. Your edits are kept.'); return; }
    const old = t.content;
    t.content = t.saved = content;
    const d = diffLines(old, content);
    if (d.added.size) arriving.set(path, d.added);
    if (t.id === active && !preview) {
      const top = el.input.scrollTop;
      const sel = [el.input.selectionStart, el.input.selectionEnd];
      el.input.value = content;
      el.input.setSelectionRange(Math.min(sel[0], content.length), Math.min(sel[1], content.length));
      el.input.scrollTop = top;
      paint();
      followHand(d.added);
    }
  });

  // keep the agent's newest line in view while it writes, unless the user is typing
  function followHand(added) {
    if (!turn || !turn.live || !added.size || document.activeElement === el.input) return;
    const lh = lineHeight();
    const y = PAD + Math.max(...added) * lh;
    const box = el.input;
    if (y < box.scrollTop || y > box.scrollTop + box.clientHeight - lh * 3) box.scrollTop = y - box.clientHeight / 2;
    syncScroll();
  }

  /* ================= agent turns ================= */

  // A turn collects what one agent did after one prompt. Agents with a readable log (Claude Code,
  // Codex) report steps themselves; for any other agent the turn is inferred from file changes.
  function startTurn(agent, prompt, quiet) {
    turn = { agent, prompt: prompt || null, entries: [], steps: [], base: new Map(), history: [], live: !quiet, dried: !!quiet, settled: !!quiet, inferred: false, started: Date.now(), ended: null };
    for (const t of tabs) if (t.path) turn.base.set(t.path, t.saved);
  }

  function endTurn(quiet) {
    if (!turn || !turn.live) return;
    turn.live = false;
    turn.ended = Date.now();
    renderLog();
    if (quiet) { turn.dried = turn.settled = true; paint(); return; }
    const t0 = turn;
    setTimeout(() => { if (turn === t0) { t0.dried = true; el.marks.classList.add('drying'); } }, 1200);
    setTimeout(() => { if (turn === t0) { t0.settled = true; if (!preview && current()) paint(); } }, 7600);
  }

  function addStep(s) {
    const step = { ...s, n: turn.steps.length + 1 };
    turn.steps.push(step);
    turn.entries.push({ type: 'step', step });
    return step;
  }

  function noteChange(path, before, content) {
    if (!turn || !turn.live) {
      // nothing announced a turn: some agent or tool is writing files, so infer one from the changes
      startTurn('Files', null);
      turn.inferred = true;
    }
    if (!turn.base.has(path)) turn.base.set(path, before === undefined ? undefined : before === null ? '' : before);
    if (turn.inferred) {
      const rel = root ? sep(path).replace(sep(root) + '/', '') : baseName(path);
      let step = turn.steps[turn.steps.length - 1];
      if (!step || step.file !== path || step.verb !== 'Changed') step = addStep({ verb: 'Changed', target: rel, file: path });
      const b = turn.base.get(path);
      if (typeof b === 'string' && content != null) {
        const d = diffLines(b, content);
        step.add = d.added.size;
        step.del = d.removed.reduce((s, r) => s + r.lines.length, 0);
      }
      clearTimeout(turn.idle);
      const t0 = turn;
      turn.idle = setTimeout(() => { if (turn === t0 && t0.inferred) endTurn(); }, 6000);
    }
    turn.history.push({ k: turn.steps.length, path, content });
    renderLog();
  }

  function onAgentEvent(ev, quiet) {
    switch (ev.kind) {
      case 'agent':
        agentInfo = { id: ev.id, name: ev.name };
        el.agentName.textContent = ev.name;
        break;
      case 'turn-start':
        if (!turn || !turn.live || turn.inferred) startTurn(agentInfo.name, null, quiet);
        break;
      case 'prompt':
        if (turn && turn.live && !turn.inferred && (!turn.prompt || (asking && turn.prompt.trim() === ev.text.trim()))) turn.prompt = ev.text;
        else startTurn(agentInfo.name, ev.text, quiet);
        break;
      case 'step':
        if (!turn || (!turn.live && !quiet) || turn.inferred) startTurn(agentInfo.name, null, quiet);
        addStep(ev);
        if (ev.file && !turn.base.has(ev.file) && disk.has(ev.file)) turn.base.set(ev.file, disk.get(ev.file));
        break;
      case 'result': {
        const s = turn && turn.steps.find((x) => x.id === ev.id);
        if (s) { s.error = ev.error; if (s.verb === 'Ran') s.out = ev.text; }
        break;
      }
      case 'say':
        if (turn) turn.entries.push({ type: 'say', text: ev.text });
        break;
      case 'turn-end':
        endTurn(quiet || ev.quiet);
        break;
    }
  }

  api.onAgent((msg) => {
    if (msg.kind === 'history') {
      turn = null;
      for (const ev of msg.events) onAgentEvent(ev, true);
      if (turn) { turn.live = false; turn.dried = turn.settled = true; }
    } else if (msg.kind === 'live') {
      for (const ev of msg.events) onAgentEvent(ev, false);
    } else onAgentEvent(msg, false);
    renderLog();
    if (current() && !preview) paint();
  });

  /* ================= asking an agent from Pebble ================= */

  // The prompt goes to the agent's own CLI in the open folder; what it does comes back through
  // its log, exactly like a session started in a terminal.
  let agentsHere = [];
  let asking = null; // { id, name } while a CLI started from here is running

  api.agents().then((list) => {
    agentsHere = list || [];
    el.askAgent.textContent = '';
    for (const a of agentsHere) el.askAgent.append(new Option(a.name, a.id));
    const saved = localStorage.getItem('pebble-ask');
    if (saved && agentsHere.some((a) => a.id === saved)) el.askAgent.value = saved;
    el.askAgent.hidden = agentsHere.length < 2;
    renderAsk();
  });
  el.askAgent.addEventListener('change', () => { localStorage.setItem('pebble-ask', el.askAgent.value); renderAsk(); });

  function renderAsk() {
    el.ask.hidden = !root || !agentsHere.length;
    const name = (agentsHere.find((a) => a.id === el.askAgent.value) || agentsHere[0] || {}).name || '';
    el.prompt.placeholder = asking ? asking.name + ' is working' : '';
    el.prompt.disabled = !!asking;
    el.askSend.querySelector('use').setAttribute('href', asking ? '#i-stop' : '#i-send');
    el.askSend.setAttribute('aria-label', asking ? 'Stop ' + asking.name : 'Send (Ctrl+Enter)');
    el.askSend.title = asking ? 'Stop' : 'Send  Ctrl+Enter';
    el.askSend.classList.toggle('stop', !!asking);
    el.askSend.disabled = !asking && !el.prompt.value.trim();
  }
  el.prompt.addEventListener('input', renderAsk);
  el.prompt.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); el.ask.requestSubmit(); }
  });

  el.ask.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (asking) { api.stopAgent(); return; }
    const text = el.prompt.value.trim();
    if (!text || !root) return;
    // the agent reads files from disk, so unsaved edits go to disk first
    for (const t of tabs.filter((x) => x.path && x.content !== x.saved)) if (!(await saveTab(t))) return;
    const id = el.askAgent.value || agentsHere[0].id;
    const res = await api.ask(id, text);
    if (res.error) { toast(res.error); return; }
    asking = { id, name: res.name };
    endPreview(false);
    startTurn(res.name, text);
    el.prompt.value = '';
    renderAsk();
    renderLog();
  });

  api.onAgentDone((r) => {
    const was = asking;
    asking = null;
    renderAsk();
    const signedOut = /auth(enticate)? login|failed to authenticate|not logged in|please log ?in|sign in again/i.test(r.out + '\n' + r.err);
    if (signedOut) toast((was ? was.name : 'The agent') + ' is signed out. Sign in to it in a terminal, then ask again.');
    else if (r.code !== 0) {
      const why = (r.err || r.out || '').split('\n').filter(Boolean).pop();
      toast(was ? was.name + ' stopped' + (why ? ': ' + why.slice(0, 160) : '.') : 'The agent stopped.');
    }
    // the log normally ends the turn; if the agent did nothing, say why in the log and end it here
    const mine = turn;
    if (mine && !mine.steps.length) {
      setTimeout(() => {
        if (!turn || turn.steps.length || (turn !== mine && turn.prompt !== mine.prompt)) return;
        const problem = agentProblem(r);
        const said = turn.entries.filter((x) => x.type === 'say');
        const dup = said.find((x) => problem && x.text.trim() === problem.trim());
        if (dup) dup.problem = true;
        else if (problem) turn.entries.push({ type: 'say', text: problem, problem: true });
        else if (r.out && !turn.entries.some((x) => x.type === 'say')) turn.entries.push({ type: 'say', text: r.out });
        if (turn.live) endTurn(false);
        renderLog();
      }, 2500);
    }
  });

  // the one line from a CLI's output that explains why it stopped
  function agentProblem(r) {
    const all = (r.err + '\n' + r.out).trim();
    const msg = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(all);
    if (msg) return msg[1].replace(/\\"/g, '"');
    const lines = all.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const bad = lines.filter((l) => /^(error|fatal|failed)\b|failed to|not supported|not logged in|unauthori[sz]ed/i.test(l)).pop();
    if (bad) return bad.replace(/^error:\s*/i, '');
    return r.code !== 0 && lines.length ? lines.pop() : '';
  }

  /* ================= agent pane ================= */

  function renderLog() {
    el.agentEmpty.hidden = !!turn;
    el.log.hidden = !turn;
    el.scrubBox.hidden = !turn || !turn.steps.length;
    el.agentEmpty.querySelector('.need-folder').hidden = !!root;
    el.agentEmpty.querySelector('.waiting').hidden = !root;
    renderAsk();
    el.agentState.textContent = turn ? (turn.live ? 'Working' : turn.ended ? ago(turn.ended) : '') : '';
    el.agentName.textContent = turn ? turn.agent : agentInfo.name;
    if (!turn) return;

    const stick = el.log.scrollTop + el.log.clientHeight >= el.log.scrollHeight - 24;
    el.log.textContent = '';
    if (turn.prompt) {
      const li = document.createElement('li');
      li.className = 'say you';
      li.textContent = turn.prompt;
      el.log.append(li);
    }
    const viewK = preview ? preview.k : turn.steps.length;
    for (const entry of turn.entries) {
      const li = document.createElement('li');
      if (entry.type === 'say') {
        li.className = 'say' + (entry.problem ? ' problem' : '');
        li.textContent = entry.text.length > 600 ? entry.text.slice(0, 600) + '…' : entry.text;
        el.log.append(li);
        continue;
      }
      const s = entry.step;
      const b = document.createElement('button');
      b.className = 'step' + (s.error ? ' failed' : '');
      if (preview && s.n === viewK) b.setAttribute('aria-current', 'step');
      b.innerHTML = '<span class="what"><b></b> <span class="target"></span></span><span class="num"></span>';
      b.querySelector('b').textContent = s.verb;
      b.querySelector('.target').textContent = s.target || '';
      const nums = s.add != null || s.del != null ? (s.add ? '+' + s.add : '') + (s.del ? ' −' + s.del : '') : s.error ? 'failed' : '';
      b.querySelector('.num').textContent = nums.trim();
      const isLast = turn.live && s === turn.steps[turn.steps.length - 1];
      if (isLast) b.insertAdjacentHTML('beforeend', '<span class="spinner" aria-hidden="true"></span>');
      b.title = (s.verb + ' ' + (s.target || '')).trim();
      b.addEventListener('click', () => goStep(s));
      li.append(b);
      if (s.out && (s.error || s === turn.steps[turn.steps.length - 1])) {
        const pre = document.createElement('pre');
        pre.className = 'step-out';
        pre.textContent = s.out;
        li.append(pre);
      }
      el.log.append(li);
    }
    if (stick) el.log.scrollTop = el.log.scrollHeight;
    el.scrub.max = String(turn.steps.length);
    el.scrub.value = String(viewK);
    el.scrub.setAttribute('aria-valuetext', preview ? 'Step ' + viewK : 'Now');
  }

  function ago(ts) {
    const s = Math.round((Date.now() - ts) / 1000);
    return s < 60 ? 'Done' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago';
  }
  setInterval(() => { if (turn && !turn.live) el.agentState.textContent = ago(turn.ended || turn.started); }, 30000);

  async function goStep(s) {
    if (s.file) {
      const t = await openPath(s.file);
      if (!t) return;
    }
    if (turn && turn.history.length) scrubTo(s.n);
  }

  // the file as it was right after step k (k = steps.length means now)
  function contentAt(path, k) {
    let c;
    for (const h of turn.history) if (h.path === path && h.k <= k) c = h.content;
    if (c === undefined) c = turn.base.get(path);
    return c;
  }

  function scrubTo(k) {
    const t = current();
    if (!turn || !t || !t.path) return;
    if (k >= turn.steps.length) return endPreview(true);
    const c = contentAt(t.path, k);
    if (typeof c !== 'string') { toast('No earlier copy of ' + t.name + ' for this step.'); return endPreview(true); }
    if (!preview) stash();
    const from = turn.base.get(t.path);
    preview = { k, from: typeof from === 'string' ? from : c };
    el.input.readOnly = true;
    el.editor.classList.add('past');
    el.input.value = c;
    lineCount = -1;
    paint();
    renderLog();
  }

  function endPreview(repaint) {
    if (!preview) return;
    preview = null;
    el.input.readOnly = false;
    el.editor.classList.remove('past');
    const t = current();
    if (t && repaint) {
      el.input.value = t.content;
      lineCount = -1;
      paint();
    }
    renderLog();
  }

  el.scrub.addEventListener('input', () => scrubTo(+el.scrub.value));

  /* ================= git pane ================= */

  let gitTimer = 0;
  function refreshGitSoon() { clearTimeout(gitTimer); gitTimer = setTimeout(refreshGit, 700); }

  async function refreshGit() {
    if (!root) { renderGit({ repo: false, noFolder: true }); return; }
    const s = await api.gitStatus();
    renderGit(s);
  }

  function renderGit(s) {
    const ok = s.repo;
    el.gitEmpty.hidden = ok;
    el.gitEmpty.querySelector('.need-folder').hidden = !s.noFolder;
    el.gitEmpty.querySelector('.no-repo').hidden = !!s.noFolder;
    el.files.hidden = !ok;
    el.commit.hidden = !ok || !s.files.length;
    el.gitHead.textContent = ok ? s.branch : 'Changes';
    el.gitState.textContent = ok ? [s.ahead ? s.ahead + ' to push' : '', s.behind ? s.behind + ' behind' : '', !s.ahead && !s.behind && s.upstream ? 'synced' : '', !s.remote ? 'no remote' : ''].filter(Boolean).join(' · ') : '';
    if (!ok) return;
    el.files.textContent = '';
    if (!s.files.length) {
      const li = document.createElement('li');
      li.className = 'say';
      li.textContent = 'Nothing to commit.';
      el.files.append(li);
      return;
    }
    const cur = current();
    for (const f of s.files) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'file';
      if (cur && cur.path && sep(cur.path).toLowerCase() === sep(f.path).toLowerCase()) b.setAttribute('aria-current', 'true');
      b.innerHTML = '<span class="file-name"></span><span class="num"></span>';
      b.querySelector('.file-name').textContent = f.rel;
      b.querySelector('.num').textContent = f.code === 'D' ? 'deleted' : (f.add ? '+' + f.add : '') + (f.del ? ' −' + f.del : '') || f.code;
      b.title = f.rel;
      b.addEventListener('click', () => (f.code === 'D' ? toast(f.rel + ' was deleted.') : openPath(f.path)));
      li.append(b);
      el.files.append(li);
    }
  }

  el.commit.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = el.msg.value.trim();
    if (!msg) { toast('Write a message first.'); el.msg.focus(); return; }
    const dirty = tabs.filter((t) => t.content !== t.saved);
    for (const t of dirty) if (!(await saveTab(t))) return;
    el.push.disabled = true;
    el.push.innerHTML = '<span class="spinner" aria-hidden="true"></span>Pushing';
    const r = await api.gitCommit(msg);
    el.push.disabled = false;
    el.push.textContent = 'Commit and push';
    if (r.error) { toast(r.error); return; }
    el.msg.value = '';
    toast(r.note);
    for (const t of tabs) if (t.path) api.gitHead(t.path).then((h) => { t.head = h; if (t.id === active) paint(); });
    refreshGit();
  });

  /* ================= side panes ================= */

  function showPane(name) {
    const same = !el.side.hidden && el.side.dataset.pane === name;
    el.side.hidden = same;
    el.side.dataset.pane = name;
    $('pane-agent').hidden = name !== 'agent';
    $('pane-git').hidden = name !== 'git';
    el.agentBtn.setAttribute('aria-pressed', String(!same && name === 'agent'));
    el.gitBtn.setAttribute('aria-pressed', String(!same && name === 'git'));
    document.querySelector('.app').classList.toggle('with-side', !el.side.hidden);
    if (name === 'git' && !same) refreshGit();
    localStorage.setItem('pebble-pane', el.side.hidden ? '' : name);
    requestAnimationFrame(placeBand);
  }
  el.agentBtn.addEventListener('click', () => showPane('agent'));
  el.gitBtn.addEventListener('click', () => showPane('git'));
  document.querySelectorAll('.do-folder').forEach((b) => b.addEventListener('click', openFolder));

  /* ================= run ================= */

  const RUNNABLE = { js: 'js', mjs: 'js', cjs: 'js', py: 'py' };

  function updateRun() {
    const t = current();
    const kind = t && RUNNABLE[t.ext];
    el.run.disabled = !running && !kind;
    el.run.title = running ? 'Stop' : kind ? 'Run  Ctrl+Enter' : 'Runs .js and .py files';
    el.run.setAttribute('aria-label', running ? 'Stop' : 'Run (Ctrl+Enter)');
    el.run.querySelector('use').setAttribute('href', running ? '#i-stop' : '#i-play');
    el.run.querySelector('span').textContent = running ? 'Stop' : 'Run';
  }

  function setOutput(open) {
    el.output.hidden = !open;
    el.consoleBtn.setAttribute('aria-pressed', String(open));
  }

  function writeOut(text, isErr) {
    const span = document.createElement('span');
    if (isErr) span.className = 'e';
    span.textContent = text;
    el.outBody.append(span);
    el.outBody.scrollTop = el.outBody.scrollHeight;
  }

  async function run() {
    if (running) return api.stop();
    const t = current();
    if (!t || !RUNNABLE[t.ext]) return;
    stash();
    setOutput(true);
    el.outBody.textContent = '';
    el.outState.className = 'output-state';
    el.outState.textContent = 'Running';
    running = true;
    updateRun();
    const res = await api.run({ filePath: t.path, content: t.content, kind: RUNNABLE[t.ext], ext: '.' + t.ext });
    if (res && res.error) {
      running = false;
      updateRun();
      el.outState.textContent = '';
      writeOut(res.error + '\n', true);
    }
  }

  api.onRunData((d) => writeOut(d.text, d.stream === 'err'));
  api.onRunExit(({ code, ms }) => {
    running = false;
    updateRun();
    const time = ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s';
    el.outState.textContent = (code === null ? 'Stopped' : 'Exit ' + code) + ' · ' + time;
    el.outState.classList.toggle('bad', code !== 0);
  });

  /* ================= chrome ================= */

  let toastTimer = 0;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.toast.hidden = true), 4000);
  }

  function setTheme(mode) {
    document.documentElement.dataset.theme = mode;
    localStorage.setItem('pebble-theme', mode);
    api.setTheme(mode);
  }

  $('btn-new').addEventListener('click', newFile);
  $('empty-new').addEventListener('click', newFile);
  $('btn-open').addEventListener('click', openFiles);
  $('empty-open').addEventListener('click', openFiles);
  $('btn-save').addEventListener('click', () => (current() ? saveTab(current()) : toast('Nothing to save.')));
  $('btn-theme').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  el.consoleBtn.addEventListener('click', () => setOutput(el.output.hidden));
  $('out-close').addEventListener('click', () => setOutput(false));
  $('out-clear').addEventListener('click', () => { el.outBody.textContent = ''; el.outState.textContent = ''; });
  el.run.addEventListener('click', run);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.pop.hidden) { closePop(); return; }
    if (e.key === 'Escape' && preview) { endPreview(true); return; }
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    const t = current();
    if (k === 'n') { e.preventDefault(); newFile(); }
    else if (k === 'o' && e.shiftKey) { e.preventDefault(); openFolder(); }
    else if (k === 'o') { e.preventDefault(); openFiles(); }
    else if (k === 's' && t) { e.preventDefault(); saveTab(t, e.shiftKey); }
    else if (k === 'w' && t) { e.preventDefault(); closeTab(t.id); }
    else if (k === 'j') { e.preventDefault(); setOutput(el.output.hidden); }
    else if (k === 'enter') { e.preventDefault(); run(); }
    else if (k === 'g' && e.shiftKey) { e.preventDefault(); showPane('git'); }
    else if (k === 'i' && e.shiftKey) { e.preventDefault(); showPane('agent'); }
    else if (k === 'tab' && tabs.length > 1) {
      e.preventDefault();
      const i = tabs.indexOf(t);
      activate(tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length].id);
    }
  });

  api.onCloseRequest(async () => {
    stash();
    const dirty = tabs.filter((t) => t.content !== t.saved);
    if (dirty.length) {
      const choice = await api.askUnsaved(dirty.map((t) => t.name));
      if (choice === 'cancel') return;
      if (choice === 'save') for (const t of dirty) if (!(await saveTab(t))) return;
    }
    api.close();
  });

  window.addEventListener('resize', placeBand);

  setTheme(localStorage.getItem('pebble-theme') || 'dark');
  showView('empty');
  updateRun();
  renderLog();
  const pane = localStorage.getItem('pebble-pane');
  if (pane !== '') showPane(pane || 'agent');
  const last = localStorage.getItem('pebble-folder');
  if (last) api.setFolder(last).then(() => useFolder(last)).catch(() => {});
  else refreshGit();

  // used by test/smoke-agent.js
  window.__pebble = { diffLines, rows, openPath, useFolder, state: () => ({ turn, tabs, root, agentInfo, preview }) };
})();
