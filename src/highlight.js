// Monochrome tokenizer. Each language is an ordered list of [class, regex] rules;
// the first rule that matches at the current position wins.
(function () {
  const JS_KW = 'await async break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield true false null undefined';
  const PY_KW = 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self';

  const words = (list) => new RegExp('\\b(?:' + list.split(' ').join('|') + ')\\b', 'y');
  const STR_DQ = /"(?:\\.|[^"\\\n])*"?/y;
  const STR_SQ = /'(?:\\.|[^'\\\n])*'?/y;
  const NUM = /\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/y;

  const LANGS = {
    js: [
      ['c', /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y],
      ['s', /`(?:\\[\s\S]|[^`\\])*`?/y],
      ['s', STR_DQ],
      ['s', STR_SQ],
      ['n', NUM],
      ['k', words(JS_KW)],
      ['f', /[A-Za-z_$][\w$]*(?=\s*\()/y],
      ['p', /[{}()[\];,.]/y],
    ],
    py: [
      ['c', /#[^\n]*/y],
      ['s', /[rbfu]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$))/y],
      ['s', /[rbfu]{0,2}"(?:\\.|[^"\\\n])*"?/y],
      ['s', /[rbfu]{0,2}'(?:\\.|[^'\\\n])*'?/y],
      ['n', NUM],
      ['k', words(PY_KW)],
      ['f', /[A-Za-z_]\w*(?=\s*\()/y],
      ['a', /@[\w.]+/y],
      ['p', /[{}()[\]:,.]/y],
    ],
    css: [
      ['c', /\/\*[\s\S]*?(?:\*\/|$)/y],
      ['s', STR_DQ],
      ['s', STR_SQ],
      ['k', /@[\w-]+/y],
      ['a', /[\w-]+(?=\s*:(?!:))/y],
      ['n', /#[\da-fA-F]{3,8}\b|-?\d*\.?\d+(?:px|rem|em|%|vh|vw|ms|s|deg|fr)?\b/y],
      ['p', /[{}();:,]/y],
    ],
    html: [
      ['c', /<!--[\s\S]*?(?:-->|$)/y],
      ['t', /<\/?[\w-]+|\/?>/y],
      ['a', /[\w:-]+(?==)/y],
      ['s', STR_DQ],
      ['s', STR_SQ],
    ],
    json: [
      ['a', /"(?:\\.|[^"\\\n])*"(?=\s*:)/y],
      ['s', STR_DQ],
      ['n', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y],
      ['k', /\b(?:true|false|null)\b/y],
      ['p', /[{}[\],:]/y],
    ],
  };

  const EXT = {
    js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js',
    py: 'py', pyw: 'py',
    css: 'css', scss: 'css',
    html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html',
    json: 'json',
  };
  const NAMES = { js: 'JavaScript', py: 'Python', css: 'CSS', html: 'HTML', json: 'JSON' };
  const TS = { ts: 'TypeScript', tsx: 'TypeScript', jsx: 'JavaScript', scss: 'SCSS', xml: 'XML', svg: 'SVG', vue: 'Vue', md: 'Markdown', txt: 'Text' };

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function highlight(text, lang) {
    const rules = LANGS[lang];
    if (!rules) return esc(text);
    let out = '';
    let plain = '';
    let i = 0;
    const len = text.length;
    while (i < len) {
      let hit = null;
      for (const [cls, re] of rules) {
        re.lastIndex = i;
        const m = re.exec(text);
        if (m && m[0].length) { hit = [cls, m[0]]; break; }
      }
      if (hit) {
        if (plain) { out += esc(plain); plain = ''; }
        out += '<span class="' + hit[0] + '">' + esc(hit[1]) + '</span>';
        i += hit[1].length;
      } else {
        // consume a whole word at once so keywords are not matched mid-identifier
        const w = /[\w$]+|[^\w$]/y;
        w.lastIndex = i;
        const m = w.exec(text);
        plain += m[0];
        i += m[0].length;
      }
    }
    return out + esc(plain);
  }

  function langOf(name) {
    const ext = (name.match(/\.([^.]+)$/) || [])[1];
    const e = ext ? ext.toLowerCase() : '';
    return { lang: EXT[e] || null, ext: e, label: TS[e] || NAMES[EXT[e]] || (e ? e.toUpperCase() : 'Text') };
  }

  window.Hl = { highlight, langOf };
})();
