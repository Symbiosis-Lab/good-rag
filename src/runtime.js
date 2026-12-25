/* Auto Rag runtime for websites.
   <p data-autorag>...</p>  or  <p data-autorag="tight|balanced|phrases">
   Measures words in the element's real font, picks whole-paragraph breaks
   (tight right edge, phrases kept together) and ends lines with <span class="ar-br">, which adds no text.
   Re-runs on resize and when fonts load. Inline markup (links, em) is kept. */
function createAutoRag(auto) {
  var PRESETS = {
    balanced: { bond: 1, tight: 1 },
    phrases: { bond: 1.5, tight: 0.5 },
    tight: { bond: 0.6, tight: 1.5 }
  };
  var BASE = {};
  for (var k in RAG.opts) BASE[k] = RAG.opts[k];

  function setPreset(name) {
    var p = PRESETS[name] || PRESETS.balanced;
    RAG.opts.bondStrong = BASE.bondStrong * p.bond;
    RAG.opts.bondPrep = BASE.bondPrep * p.bond;
    RAG.opts.bondMedium = BASE.bondMedium * p.bond;
    RAG.opts.bondName = BASE.bondName * p.bond;
    RAG.opts.shortScale = BASE.shortScale * p.tight;
  }

  var canvas = document.createElement('canvas');
  var ctx = canvas.getContext('2d');
  var originals = new WeakMap();

  function fontOf(el) {
    var cs = getComputedStyle(el);
    return {
      font: cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily,
      size: cs.fontSize,
      letter: cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing,
      word: cs.wordSpacing === 'normal' || cs.wordSpacing === '0px' ? 0 : parseFloat(cs.wordSpacing),
      width: el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      k: 1,
      indent: parseFloat(cs.textIndent) || 0
    };
  }

  // canvas and the page do not always agree (variable fonts, optical size, hinting):
  // set the whole text on one line in the real element and scale canvas widths to match
  function calibrate(el, f, text) {
    var words = text.replace(/\s+/g, ' ').trim();
    if (!words) return 1;
    var probe = document.createElement('span');
    probe.style.cssText = 'white-space:nowrap;position:absolute;visibility:hidden;left:0;top:0;';
    probe.textContent = words;
    el.appendChild(probe);
    var dom = probe.getBoundingClientRect().width;
    el.removeChild(probe);
    f.k = 1;
    var me = measureWords(words.split(' '), f), model = 0;
    for (var i = 0; i < me.widths.length; i++) model += me.widths[i] + (i < me.widths.length - 1 ? me.space : 0);
    f.k = model > 0 && dom > 0 ? dom / model : 1;
    return f.k;
  }

  // text set against the right edge (Arabic, Hebrew, right-aligned captions) has its rag on the left
  function ragsLeft(cs) { var a = cs.textAlign; return /right$/.test(a) || (cs.direction === 'rtl' ? /^(start|justify|-webkit-auto)$/.test(a) : a === 'end'); }

  // letters as tracking counts them: a Thai vowel or an accent sits on its letter and takes no space of its own
  function letters(s) { return Array.from(s.replace(/[\p{M}\p{Cf}]/gu, '')).length; }

  function measureWords(words, f) {
    ctx.font = f.font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = f.letter;
    var ls = ('letterSpacing' in ctx) ? 0 : parseFloat(f.letter) || 0;
    var k = f.k || 1;
    var widths = [], space = (ctx.measureText(' ').width + f.word + ls) * k;
    for (var i = 0; i < words.length; i++) widths.push((ctx.measureText(words[i]).width + ls * letters(words[i])) * k);
    return { widths: widths, space: space };
  }

  // plain text -> words, remembering the text offset of each word's following space
  function tokenize(text) {
    var words = [], after = [], re = /\S+/g, m;
    while ((m = re.exec(text))) { words.push(m[0]); after.push(m.index + m[0].length); }
    return { words: words, after: after };
  }

  /* A line end is generated content, so copying and textContent read the words as written, the space included.
     A page may also carry its own rag breaks (.rag-br), which would double the lines. */
  var GUARD = '.ar-br,.ar-hy{display:inline!important;white-space:normal!important}.ar-br{margin:0!important;border:0!important;padding:0!important}' +
    '.ar-br::after{content:"\\A"!important;white-space:pre!important}.ar-hy::after{content:"-"!important}' +
    ':is(p,li,blockquote,figcaption,dd,dt,h1,h2,h3,h4,h5,h6):has(.ar-br, .ar-fit) .rag-br{display:none!important}';
  function guardStyle(el) {
    var doc = el.ownerDocument, root = el.getRootNode(), own = root.nodeType === 11 ? root : doc, to = own === doc ? doc.head || doc.documentElement : root;
    if (to.querySelector('#ar-ends')) return;
    var st = doc.createElement('style'); st.id = 'ar-ends'; st.textContent = GUARD;
    to.appendChild(st);
    if (st.sheet) return;
    var sheet = new doc.defaultView.CSSStyleSheet();     // a content security policy refused the <style>
    sheet.replaceSync(GUARD);
    own.adoptedStyleSheets = own.adoptedStyleSheets.concat(sheet);
  }

  function lineEnd(el) {
    guardStyle(el);
    var br = document.createElement('span'); br.className = 'ar-br';
    return br;
  }

  // end the line at the whitespace character at text offset `off`, which stays in the text
  function breakAt(el, off) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n, pos = 0;
    while ((n = walker.nextNode())) {
      var len = n.data.length;
      if (off < pos + len) {
        var space = n.splitText(off - pos), br = lineEnd(el);
        space.splitText(1);
        if (!/[ \t\n\r\f]/.test(space.data)) space.data = ' ';     // a no-break space would not collapse at the line's end
        n.parentNode.insertBefore(br, space);
        br.appendChild(space);
        return;
      }
      pos += len;
    }
  }

  /* which visual line each rect sits on. A rect is as tall as its font's ascent + descent, so an italic
     from another face, code or a footnote mark has a different top on the same line: go by overlap, not by top.
     Rects far taller than the text (a drop cap, a box around several lines) never define a line. */
  function groupLines(rects) {
    var hs = [], lines = [], at = [], i, j;
    for (i = 0; i < rects.length; i++) if (rects[i].width > 0 && rects[i].height > 0) hs.push(rects[i].height);
    hs.sort(function (a, b) { return a - b; });
    var tall = hs.length ? hs[hs.length >> 1] * 1.9 : 0;
    for (i = 0; i < rects.length; i++) {
      var q = rects[i], hit = -1; at.push(-1);
      if (!(q.width > 0 && q.height > 0) || q.height > tall) continue;
      for (j = lines.length - 1; j >= 0 && hit < 0; j--) {
        var l = lines[j], over = Math.min(l.bottom, q.bottom) - Math.max(l.top, q.top);
        if (over >= Math.min(l.bottom - l.top, q.height) * 0.5) hit = j;
      }
      if (hit < 0) { hit = lines.length; lines.push({ top: q.top, bottom: q.bottom }); }
      else if (q.height > lines[hit].bottom - lines[hit].top) lines[hit] = { top: q.top, bottom: q.bottom };
      at[i] = hit;
    }
    for (i = 0; i < rects.length; i++) if (rects[i].height > tall && rects[i].width > 0) {
      var best = Infinity;
      for (j = 0; j < lines.length; j++) { var d = Math.abs(lines[j].top - rects[i].top); if (d < best) { best = d; at[i] = j; } }
    }
    return { count: lines.length, at: at };
  }

  // words and icons only: the box of an element around several lines is not a line
  function lineCount(el) {
    var r = document.createRange(), rects = [], n;
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while ((n = w.nextNode())) {
      if (n.nodeType === 3) { if (!/\S/.test(n.data)) continue; r.selectNodeContents(n); rects.push.apply(rects, [].slice.call(r.getClientRects())); }
      else if (!n.firstChild) rects.push.apply(rects, [].slice.call(n.getClientRects()));
    }
    return groupLines(rects).count;
  }

  // fit: { intensity 0..1, words: bool, letters: bool }
  function solveWords(words, f, preset, shrink, fit) {
    setPreset(preset);
    var me = measureWords(words, f);
    var n = words.length, spaces = [], hard = [], nb = [], chars = [];
    for (var i = 0; i < n; i++) { spaces.push(i < n - 1 ? me.space : 0); hard.push(false); nb.push(false); chars.push(words[i].length); }
    var adj = fit && fit.intensity > 0 ? { intensity: fit.intensity, em: parseFloat(f.size), chars: chars, words: fit.words !== false, letters: fit.letters !== false } : null;
    return RAG.solveFit(words, me.widths, spaces, hard, nb, f.width - (shrink || 0), f.indent, adj);
  }
  function solveText(text, f, preset, shrink, fit) {
    var tk = tokenize(text);
    return { tk: tk, r: solveWords(tk.words, f, preset, shrink, fit) };
  }
  function fitOf(el) {
    var v = el.getAttribute('data-autorag-fit');
    if (v === null) return null;
    var sp = (el.getAttribute('data-autorag-spacing') || 'words letters');
    return { intensity: Math.max(0, Math.min(1, parseFloat(v) || 0)), words: sp.indexOf('words') >= 0, letters: sp.indexOf('letters') >= 0 };
  }
  // wrap every text run in a span carrying its line's word / letter spacing
  function applyFit(el, fit) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT), n, line = 0, runs = [];
    while ((n = walker.nextNode())) {
      if (n.nodeType === 1 && n.classList.contains('ar-br')) { line++; continue; }
      if (n.nodeType === 3 ? /\S/.test(n.data) : n.classList.contains('ar-hy')) runs.push([n, line]);      // the hyphen is set like the letters
    }
    var perLine = [];
    for (var i = 0; i < runs.length; i++) {
      var f = fit[runs[i][1]]; if (!f) continue;
      var t = runs[i][0], cs = getComputedStyle(t.parentNode);
      var baseL = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing);
      var baseW = cs.wordSpacing === 'normal' ? 0 : parseFloat(cs.wordSpacing);
      var span = document.createElement('span');
      span.className = 'ar-fit'; guardStyle(el);
      span.style.letterSpacing = (baseL + f.ls).toFixed(3) + 'px';
      span.style.wordSpacing = (baseW + f.ws).toFixed(3) + 'px';
      span.__ls = baseL + f.ls; span.__base = baseL;
      t.parentNode.insertBefore(span, t); span.appendChild(t);
      (perLine[runs[i][1]] = perLine[runs[i][1]] || []).push(span);
    }
    return perLine;
  }

  // measure every finished line on the page and nudge its tracking until it
  // lands where the plan said (the right edge of the rectangle)
  // lim (optional): [min, max] px of tracking change allowed per character, from the text's own
  function correctLines(el, perLine, plan, f, lim) {
    var box = el.getBoundingClientRect(), cs = getComputedStyle(el);
    var left = box.left + parseFloat(cs.paddingLeft), right = box.right - parseFloat(cs.paddingRight);
    var rightAlign = ragsLeft(cs);
    var em = parseFloat(f.size);
    for (var pass = 0; pass < 3; pass++) {
      var worst = 0;
      for (var i = 0; i < plan.length - 1; i++) {
        var spans = perLine[i]; if (!spans || !spans.length) continue;
        var lo = Infinity, hi = -Infinity, chars = 0;
        for (var j = 0; j < spans.length; j++) {
          var rs = spans[j].getClientRects();
          for (var q = 0; q < rs.length; q++) { lo = Math.min(lo, rs[q].left); hi = Math.max(hi, rs[q].right); }
          chars += spans[j].firstChild.className === 'ar-hy' ? 1 : letters(spans[j].textContent);
        }
        if (!isFinite(hi) || !chars) continue;
        var actual = rightAlign ? right - lo : hi - left;
        var err = actual - plan[i].Leff;
        worst = Math.max(worst, Math.abs(err));
        if (Math.abs(err) < 0.3) continue;
        for (var j2 = 0; j2 < spans.length; j2++) {
          var nl = spans[j2].__ls - err / chars;
          nl = lim ? Math.max(spans[j2].__base + lim[0], Math.min(spans[j2].__base + lim[1], nl)) : Math.max(-0.05 * em, Math.min(0.03 * em, nl));
          spans[j2].__ls = nl;
          spans[j2].style.letterSpacing = nl.toFixed(3) + 'px';
        }
      }
      if (worst < 0.3) break;
    }
  }

  function rag(el) {
    if (!originals.has(el)) originals.set(el, el.innerHTML);
    el.innerHTML = originals.get(el);
    var text = el.textContent;
    if (!/\S\s+\S/.test(text)) return;
    var f = fontOf(el);
    if (f.width <= 0) return;
    var preset = el.getAttribute('data-autorag') || 'balanced';
    var fit = fitOf(el);
    calibrate(el, f, text);
    for (var attempt = 0; attempt < 4; attempt++) {
      var s = solveText(text, f, preset, 1 + attempt * 2, fit);
      if (!s.r) return;
      for (var b = s.r.breaks.length - 1; b >= 0; b--) breakAt(el, s.tk.after[s.r.breaks[b]]);
      if (fit && fit.intensity > 0) correctLines(el, applyFit(el, s.r.fit), s.r.fit, f);
      s.k = f.k;
      if (lineCount(el) <= s.r.lines.length) { el.__autorag = s; return; }
      el.innerHTML = originals.get(el);
    }
  }

  function ragAll(root) {
    var els = (root || document).querySelectorAll('[data-autorag]');
    for (var i = 0; i < els.length; i++) rag(els[i]);
  }

  var widths = new WeakMap();
  var ro = auto && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      var el = entries[i].target, w = el.clientWidth;
      if (widths.get(el) === w) continue;   // our own line ends don't change the width
      widths.set(el, w);
      rag(el);
    }
  }) : null;
  function watch(root) {
    if (!ro) return;
    var els = (root || document).querySelectorAll('[data-autorag]');
    for (var i = 0; i < els.length; i++) ro.observe(els[i]);
  }

  // phrase-safe HTML: glue bonded words with &nbsp; so ANY width keeps phrases
  function phraseSafe(text, preset) {
    setPreset(preset || 'balanced');
    var tk = tokenize(text), out = '';
    for (var i = 0; i < tk.words.length; i++) {
      out += escapeHtml(tk.words[i]);
      if (i < tk.words.length - 1) out += RAG.breakPenalty(tk.words, i) >= RAG.opts.bondPrep ? '&nbsp;' : ' ';
    }
    return out;
  }
  function escapeHtml(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function init() {
    var go = function () { ragAll(); watch(); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(go); else go();
  }
  if (auto) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }

  return { _measure: measureWords, _breakAt: breakAt, _lineEnd: lineEnd, _lineCount: lineCount, _groupLines: groupLines, _letters: letters, _ragsLeft: ragsLeft, _applyFit: applyFit, _correctLines: correctLines, _originals: originals, calibrate: calibrate, solveWords: solveWords, tokenize: tokenize, reset: function (el) { originals.delete(el); widths.delete(el); }, watch: watch, rag: rag, ragAll: ragAll, solveText: solveText, phraseSafe: phraseSafe, fontOf: fontOf, presets: PRESETS };
}
