/* Good Rag page check: reads every paragraph on the page (never changes it), keeps the ones Good Rag can
   clearly improve, and marks them in red pen: a line down a poor rag, a note beside a widow (a last line of one word). */
var GoodRagCheck = (function () {
  var E = GoodRagEngine, AR = AutoRag, NS = 'http://www.w3.org/2000/svg';
  var SKIP = 'nav,pre,code,kbd,textarea,input,select,button,svg,math,[contenteditable=""],[contenteditable=true],[data-good-rag-ui],[data-good-rag-check=off]';
  var MAX_ITEMS = 300, MAX_WORDS = 600;
  /* a rag is poor when its lines end over more than 8% of the measure, or 2 letters' height in a wide column, where
     the eye sees the gap and not the share. Worth a mark only when Good Rag would clearly bring that down */
  var SPREAD = 8, EMS = 2, GAIN = 0.75;
  function limit(em, W) { return Math.min(SPREAD, EMS * em / W * 100); }

  function rms(ws, W) {
    var hi = Math.max.apply(null, ws), s = 0;
    ws.forEach(function (w) { s += Math.pow((hi - w) / W * 100, 2); });
    return { rms: Math.sqrt(s / ws.length), spread: (hi - Math.min.apply(null, ws)) / W * 100 };
  }
  function lastWordWidth(el) {
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n, last = null;
    while ((n = w.nextNode())) if (/\S/.test(n.data)) last = n;
    if (!last) return 0;
    var word = E.lastWord(last.data, el), at = last.data.lastIndexOf(word), r = document.createRange();
    r.setStart(last, at); r.setEnd(last, at + word.length);
    return r.getBoundingClientRect().width;
  }
  function eligible(el) {
    if (E.isList(el) || el.closest(SKIP) || el.querySelector('video,canvas,input,select,textarea,iframe')) return false;
    var cs = getComputedStyle(el), a = cs.textAlign;
    if (!AR._ragsLeft(cs) && !(cs.direction === 'rtl' ? /left$|^end$/ : /left$|^start$|^-webkit-auto$/).test(a)) return false;
    if ((cs.whiteSpace.indexOf('normal') < 0 && (/nowrap|^pre$/.test(cs.whiteSpace) || /\n/.test(el.textContent.trim()))) || cs.visibility === 'hidden') return false;
    if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + 2) return false;     // cut short: its last line is not the last
    if (cs.writingMode && cs.writingMode !== 'horizontal-tb') return false;
    if (parseFloat(cs.columnCount) > 1) return false;
    return true;
  }
  // the best Good Rag can do for a paragraph someone has already set: its own level and width, nothing set by hand
  function best(G) { var T = E.norm({ level: G.S.level }); if (G.S.width) { T.width = G.S.width; T.past = G.S.past; } return T; }
  // what is wrong with one paragraph, or null. G: how Good Rag has set it, when it has. Then the lines are judged as they
  // stand, so a paragraph made worse by hand is marked too, unless it is already as good as it gets
  function inspect(el, S, G) {
    if (G) { S = best(G); if (!G.plan || JSON.stringify(E.norm(G.S)) === JSON.stringify(S)) return null; }
    var fl = G ? { text: E.flowText(el).text, icons: E.flow(el).icons, ends: el.__grEnds || [] } : E.handLines(el) ? { text: E.textOf(el), icons: [], ends: [] } : E.flowText(el), text = fl.text, words = E.wordCount(text);
    if (words < 8 || words > MAX_WORDS || !eligible(el)) return null;
    var f = E.fontFor(el, G ? (G.S.width > 0 ? 0 : el.__grHand) : E.handWidth(el, E.handLines(el))), W = f.width; if (!(W > 80)) return null;
    f.icons = fl.icons; f.ends = fl.ends;
    var L = E.lineBoxes(el); if (L.length < 2) return null;
    // a line that stops at a set line break is a last line too: its length says nothing about the rag
    var stops = fl.ends.length && !G ? E.flow(el).ends.map(function (b) { var r = b.getBoundingClientRect(); return (r.top + r.bottom) / 2; }) : [];
    var body = L.slice(0, -1).filter(function (l, i) { if (G) { var gl = G.plan.r.lines[i]; return !gl || G.plan.hardIdx.indexOf(gl[1] - 1) < 0; } return !stops.some(function (y) { return y > l.top && y < l.bottom; }); }).map(function (l) { return l.width; }), last = L[L.length - 1];
    var lone = last.width - f.indent <= lastWordWidth(el) + 1.5, now = body.length > 1 ? rms(body, W) : { rms: 0, spread: 0 }, poor = now.spread >= limit(parseFloat(f.size), W);
    if (!lone && !poor) return null;
    var p = E.plan(el, S, f, text, 1); if (!p || p.r.fit.length < 2) return null;
    var set = p.r.fit.filter(function (x, i) { return i < p.r.fit.length - 1 && p.hardIdx.indexOf(p.r.lines[i][1] - 1) < 0; }).map(function (x) { return x.Leff; });
    var then = set.length ? rms(set, W) : { rms: 0 }, lr = p.r.lines[p.r.lines.length - 1];
    poor = poor && then.rms <= now.rms * GAIN;
    lone = lone && lr[1] - lr[0] > 1;
    if (!poor && !lone) return null;
    var b = el.getBoundingClientRect();
    return { el: el, set: !!G, gr: G || null, w: el.clientWidth, poor: poor, widow: lone, left: E.ragsLeft(el), em: parseFloat(f.size), ink: light(getComputedStyle(el).color) ? '#ff7466' : '#b20707',
      lines: L.map(function (l) { return { l: l.left - b.left, r: l.right - b.left, t: l.top - b.top, b: l.bottom - b.top }; }) };
  }
  function light(c) { var m = c.match(/[\d.]+/g); return !!m && m.length > 2 && m[0] * 0.3 + m[1] * 0.59 + m[2] * 0.11 > 150; }

  // the hero's rag line: straight beside each line, an S-curve where one line gives way to the next
  function ragPath(it) {
    var o = it.em * 0.42, L = it.lines.slice(0, -1), x = function (i) { return (it.left ? L[i].l - o : L[i].r + o).toFixed(1); };       // a left rag is drawn down the left
    var d = 'M' + x(0) + ' ' + (L[0].t + (L[0].b - L[0].t) * 0.2).toFixed(1);
    for (var i = 1; i < L.length; i++) {
      var y = (L[i - 1].b + L[i].t) / 2, k = (L[i].b - L[i - 1].b) * 0.34;
      d += 'L' + x(i - 1) + ' ' + (y - k).toFixed(1) + 'C' + x(i - 1) + ' ' + y.toFixed(1) + ' ' + x(i) + ' ' + y.toFixed(1) + ' ' + x(i) + ' ' + (y + k).toFixed(1);
    }
    var e = L[L.length - 1];
    return d + 'L' + x(L.length - 1) + ' ' + (e.b - (e.b - e.t) * 0.15).toFixed(1);
  }
  function svg(tag, at) { var n = document.createElementNS(NS, tag); for (var k in at) n.setAttribute(k, at[k]); return n; }
  function note(it, x, y, word) {
    var fs = Math.max(12, Math.min(20, it.em * 1.02)), g = svg('g', { transform: 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(-4)', 'class': 'nt' });
    var t = svg('text', { 'font-size': fs.toFixed(1), fill: it.ink }); t.textContent = '← ' + word; g.appendChild(t);
    if (it.left) {                                           // the same arrow turned round, after the word
      var ar = svg('text', { 'font-size': fs.toFixed(1), fill: it.ink, transform: 'scale(-1 1)' }); ar.textContent = '←'; g.appendChild(ar);
      t.textContent = word; t.setAttribute('text-anchor', 'end'); t.setAttribute('x', (-fs * 1.15).toFixed(1));
    }
    return g;
  }
  function draw(it, room) {
    var s = svg('svg', { 'class': 'mk', width: 1, height: 1 });
    if (it.poor) s.appendChild(svg('path', { d: ragPath(it), pathLength: 1, fill: 'none', stroke: it.ink, 'stroke-width': Math.max(1.2, it.em * 0.095).toFixed(2), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    var last = it.lines[it.lines.length - 1];
    if (it.widow) s.appendChild(note(it, it.left ? last.l - it.em * 0.55 : last.r + it.em * 0.55, last.b - (last.b - last.t) * 0.2, 'Widow'));
    else if (room >= it.em * 6.5) {                          // only where nothing sits beside it
      var body = it.lines.slice(0, -1), top = body.reduce(function (a, l) { return (it.left ? l.l < a.l : l.r > a.r) ? l : a; });
      s.appendChild(note(it, it.left ? top.l - it.em * 1.4 : top.r + it.em * 1.4, (top.t + top.b) / 2 + it.em * 0.3, 'Poor rag'));
    }
    return s;
  }

  /* o: root (shadow root for the marks), candidate(el), room(el), seen(el), fixed(el), settings(), change() */
  function start(o) {
    var items = [], known = new WeakMap(), sets = new WeakMap(), layer = document.createElement('div'), dead = false, busy = false, again = false, frame = 0, timer = 0;
    layer.className = 'marks'; o.root.insertBefore(layer, o.root.firstChild);
    // anything that moves a line end: edited copy, a new typeface or size, another width
    var key = function (el) { var c = getComputedStyle(el); return [el.clientWidth, c.fontFamily, c.fontSize, c.fontWeight, c.letterSpacing, c.wordSpacing, c.lineHeight, c.textAlign, c.color, el.textContent].join('|'); };
    var drop = function (it) { if (it.svg) it.svg.remove(); var i = items.indexOf(it); if (i >= 0) items.splice(i, 1); };

    var live = function (it) { return it.el.isConnected && it.set === o.fixed(it.el); };      // an item speaks for one state: the original, or as set

    function consider(el) {
      var G = el.__goodrag && !el.__grOff ? el.__goodrag : null;
      if (G && !o.fixed(el)) return;                         // showing the original for a moment
      /* once a paragraph is set it re-sets itself at every width, so it is never marked again */
      if (G) { items.filter(function (x) { return x.el === el; }).forEach(drop); return; }
      else { var k = key(el); if (known.get(el) === k) return; known.set(el, k); }
      items.filter(function (x) { return x.el === el && x.set === !!G; }).forEach(drop);      // the mark for the original waits for "before" and reset
      if (items.length >= MAX_ITEMS) return;
      var it = null; try { it = inspect(el, o.settings(), G); } catch (e) {}
      if (!it) return;
      if (G || !el.closest('[data-good-rag-marks=own]')) {      // a page that draws its own marks only has them for its original lines
        it.svg = draw(it, o.room(el, it.left)); layer.appendChild(it.svg); }
      items.push(it);
    }
    // in slices of a few ms, so a long article never stutters
    function scan() {
      if (dead) return; if (busy) { again = true; return; }
      busy = true;
      var tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), els = new Set();
      (function slice() {
        if (dead) return;
        var t0 = performance.now(), n;
        while (performance.now() - t0 < 8) {
          n = tw.nextNode();
          if (!n) {
            items.slice().forEach(function (it) { if (it.el.isConnected) consider(it.el); else drop(it); });   // also the ones now too short to be found above
            items.sort(function (a, b) { return a.el.compareDocumentPosition(b.el) & 4 ? -1 : 1; });
            busy = false; o.change(); if (again) { again = false; later(); } return;
          }
          if (n.data.length < 12 || !n.parentElement) continue;
          var c = o.candidate(n.parentElement); if (c && !els.has(c)) { els.add(c); consider(c); }
        }
        setTimeout(slice, 0);
      })();
    }
    function later() { if (!timer) timer = setTimeout(function () { timer = 0; scan(); }, 600); }   // at most every 600 ms, however busy the page
    var mo = new MutationObserver(later); mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });   // hot reload edits text, classes and stylesheets in place
    // and what only shows later: a section scrolled to, a tab or accordion opened, an entrance that has finished
    var EV = ['resize', 'transitionend', 'animationend', 'toggle', 'click'], calm = 0, scrolled = function () { clearTimeout(calm); calm = setTimeout(later, 250); };
    EV.forEach(function (e) { addEventListener(e, later, true); }); addEventListener('scroll', scrolled, true);
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(scan);

    return {
      pending: function () { return items.filter(live); },
      has: function (el) { return items.some(function (it) { return it.el === el && live(it); }); },
      wrong: function (el) { return items.some(function (it) { return it.el === el && it.set && live(it); }); },      // set, and still bad
      busy: function () { return busy; },
      forget: function (el, set) { items.filter(function (x) { return x.el === el && (!set || x.set); }).forEach(drop); },
      // marks live in page coordinates, so they scroll with the page; this only corrects them when something moves
      tick: function () {
        frame++;
        var base = layer.getBoundingClientRect(), stale = false;
        items.forEach(function (it, i) {
          if (!it.svg) return;
          var r = it.el.getBoundingClientRect(), hide = !r.width || !live(it) || (it.set && it.el.__goodrag !== it.gr);      // set again since: the scan redraws it
          if (!hide && (frame + i) % 20 === 0) it.off = r.bottom > 0 && r.top < innerHeight && !o.seen(it.el);
          if (!hide && Math.abs(it.el.clientWidth - it.w) > 1) { hide = true; stale = true; }
          var at = hide || it.off ? '' : (r.left - base.left).toFixed(1) + 'px,' + (r.top - base.top).toFixed(1) + 'px';
          if (at === it.at) return; it.at = at;
          it.svg.style.display = at ? '' : 'none'; if (at) it.svg.style.transform = 'translate(' + at + ')';
        });
        if (stale && frame % 30 === 0) later();
      },
      stop: function () { dead = true; mo.disconnect(); clearTimeout(timer); clearTimeout(calm); EV.forEach(function (e) { removeEventListener(e, later, true); }); removeEventListener('scroll', scrolled, true); layer.remove(); }
    };
  }
  return { start: start, inspect: inspect, best: best };
})();
