/* Good Rag on a page: what goodrag.js does for readers. Elements with data-good-rag='{...}' are registered, set once
   the fonts are in, and set again when their column changes. The panel (goodrag-panel.js) is not part of it: it is
   loaded when asked for, builds on this registry, and takes over the paragraphs already here instead of setting them again. */
(function () {
  var E = GoodRagEngine, REG = [], me = document.currentScript;      // read now: it is null once this script has run
  function entryOf(el) { for (var i = 0; i < REG.length; i++) if (REG[i].el === el) return REG[i]; return null; }
  // filled in by the panel when it loads: hold (showing the original page), set (the paragraph it is editing),
  // adopt (tuning saved in dev mode), changed and gone (to keep its list up to date)
  var panel = {};

  /* Every paragraph Good Rag has set is set again when its column changes: a new width, a new type size at a
     breakpoint, a font that arrives late. It happens before the page is painted, so old breaks never show in a new column. */
  var lastW = new WeakMap(), watched = [];
  function shape(el) { var c = getComputedStyle(el), p = el.parentElement; return [el.clientWidth, p && el.__goodrag && el.__goodrag.S.width ? p.clientWidth + '/' + (innerWidth > 820) : '', c.fontSize, c.fontFamily, c.fontWeight, c.letterSpacing, c.textAlign].join('|'); }
  function reset(el, force) {
    if (panel.hold && panel.hold()) return;
    if (!el.isConnected || !el.clientWidth) return;
    var k = shape(el); if (!force && lastW.get(el) === k) return;
    var en = entryOf(el);
    if (!el.__grOff && !(panel.set && panel.set(el))) {
      if (en) E.ragWith(el, en.S);
      else if (el.__goodrag) E.ragWith(el, el.__goodrag.S);
    }
    lastW.set(el, shape(el));
  }
  var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(function (en) { en.forEach(function (x) { reset(x.target); }); }) : null;
  function watch(el) { if (watched.indexOf(el) < 0) watched.push(el); if (ro) ro.observe(el); }
  function all(force) { watched = watched.filter(function (el) { return el.isConnected; }); watched.forEach(function (el) { reset(el, force); }); }
  addEventListener('resize', function () { all(); });
  addEventListener('beforeprint', function () { all(); });
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', function () { all(true); });

  function whenReady(fn) { (document.fonts ? document.fonts.ready : Promise.resolve()).then(fn); }
  function attrSettings(el) { try { return JSON.parse(el.getAttribute('data-good-rag') || '{}'); } catch (e) { return {}; } }

  // Declare a paragraph in code. In dev, values tuned in the panel override the code values
  // (kept in localStorage per name) until you copy them back. Returns an unregister function.
  function register(el, name, code, kind) {
    var en = entryOf(el);
    name = name || el.getAttribute('data-good-rag-name') || el.id || el.textContent.replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ').slice(0, 40);
    code = E.norm(code || {});
    if (!en) { en = { el: el, name: name, code: code, kind: kind || 'js', S: code }; REG.push(en); }
    else { en.name = name; en.code = code; en.kind = kind || en.kind; en.S = code; }
    if (panel.adopt) panel.adopt(en);
    lastW.set(el, shape(el));                                    // not before the fonts are in, and then once
    whenReady(function () { if (entryOf(el)) { if (el.clientWidth) reset(el, true); else lastW.delete(el); } });
    watch(el);
    if (panel.changed) panel.changed();
    return function () {
      var i = REG.indexOf(en); if (i >= 0) REG.splice(i, 1);
      if (ro) ro.unobserve(el); watched = watched.filter(function (x) { return x !== el; });
      if (panel.gone) panel.gone(el);
    };
  }

  // data-dev on the script tag, or ?goodrag in the address, opens the panel: goodrag-panel.js, from beside this file
  var want = !!(me && me.hasAttribute('data-dev')) || /[?&]goodrag\b/.test(location.search);
  function auto() {
    var els = document.querySelectorAll('[data-good-rag]');
    for (var i = 0; i < els.length; i++) if (!entryOf(els[i])) register(els[i], null, attrSettings(els[i]), 'html');
    if (!want) return;
    if (api.dev) { api.dev(); return; }
    page.pending = true;                                         // the panel opens itself when it arrives
    // beside this file: data-dev is on its own tag; ?goodrag only when this is goodrag.js, not a bundle it was built into
    var src = me && me.src && (me.hasAttribute('data-dev') || /goodrag[^\/]*\.js([?#]|$)/i.test(me.src)) ? me.src : '';
    Promise.resolve().then(function () {                         // unless it came in the same file (the extension)
      if (!page.pending || api.dev || !src) return;
      var s = document.createElement('script'); s.src = new URL('goodrag-panel.js', src).href;
      document.head.appendChild(s);
    });
  }
  var api = { register: register, list: function () { return REG.map(function (en) { return { name: en.name, el: en.el, settings: en.S, code: en.code }; }); },
    apply: function (el, s) { var r = E.ragWith(el, s || {}); if (r) { el.__grOff = false; watch(el); } return r; }, restore: E.restore, engine: E };
  // for the panel only
  var page = { REG: REG, entryOf: entryOf, watch: watch, watched: function () { return watched; }, panel: panel, pending: false };
  Object.defineProperty(api, '_page', { value: page });
  window.GoodRag = api;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto);
  else auto();
})();
