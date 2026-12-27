// Good Rag at build time. Opens your built pages in a headless browser, sets every [data-good-rag] paragraph with the
// same engine as good-rag/engine at a few screen widths, and writes the line breaks and spacing into the HTML with CSS
// container queries. The page then ships no Good Rag script and measures nothing: the browser picks the set that fits
// the paragraph's width. At a width none of them fits, the paragraph wraps as it would without Good Rag.
//
//   import { bake } from 'good-rag/bake'
//   await bake({ dir: 'dist' })
//
// Needs Playwright and its Chromium in the project that builds the site: npm i -D playwright && npx playwright install chromium
import http from 'node:http'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join, normalize, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// phones people use most, a tablet, a laptop. Paragraphs in a fixed-width column come out the same at most of them
export const WIDTHS = [320, 360, 375, 390, 412, 430, 768, 1024, 1280]

const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' }

/* ---- finding the paragraphs in the HTML as written ----
   Only the inside of each [data-good-rag] element and its opening tag are rewritten; every other byte of the file stays. */
const RAW = /^(script|style|textarea|title|xmp|template)$/i
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i
function attrsOf(s) {
  const out = [], re = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m
  while ((m = re.exec(s))) out.push({ name: m[1].toLowerCase(), value: m[2] ?? m[3] ?? m[4] ?? '', at: m.index, end: m.index + m[0].length })
  return out
}
export function findMarked(html) {
  const found = [], open = []
  const tag = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\/([a-zA-Z][^\s\/>]*)\s*>|<([a-zA-Z][^\s\/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g
  let m
  while ((m = tag.exec(html))) {
    if (m[1]) {                                                   // a closing tag
      const name = m[1].toLowerCase()
      for (let i = open.length - 1; i >= 0; i--) {
        if (open[i].name !== name) continue
        if (open[i].mark) open[i].mark.innerEnd = m.index, open[i].mark.end = m.index + m[0].length
        open.length = i
        break
      }
      continue
    }
    if (!m[2]) continue
    const name = m[2].toLowerCase(), raw = m[3] || ''
    if (RAW.test(name)) {                                         // skip to its end: a script may hold anything
      const close = new RegExp(`</${name}\\s*>`, 'ig'); close.lastIndex = tag.lastIndex
      const c = close.exec(html); tag.lastIndex = c ? close.lastIndex : html.length
      continue
    }
    if (VOID.test(name) || /\/\s*$/.test(raw)) continue
    const attrs = attrsOf(raw), a = attrs.find((x) => x.name === 'data-good-rag')
    const entry = { name, mark: null }
    if (a) {
      const attrStart = m.index + 1 + m[2].length
      entry.mark = { name, start: m.index, openEnd: tag.lastIndex, attr: { start: attrStart + a.at, end: attrStart + a.end, value: a.value }, innerEnd: -1, end: -1 }
      found.push(entry.mark)
    }
    open.push(entry)
  }
  return found.filter((f) => f.innerEnd >= 0)
}
const unq = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
const q = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/* ---- the browser side, run inside the page ---- */
function inPage() {
  var W = window.__grBake = {};
  var E = window.__grEngine;
  function px(v) { return v === 'normal' ? 0 : parseFloat(v) || 0; }
  function contentWidth(el) { var cs = getComputedStyle(el); return el.getBoundingClientRect().width - px(cs.paddingLeft) - px(cs.paddingRight) - px(cs.borderLeftWidth) - px(cs.borderRightWidth); }
  function settings(el) { try { return JSON.parse(el.getAttribute('data-good-rag') || '{}') || {}; } catch (e) { return {}; } }

  // words and their boxes, grouped into lines: what a reader sees
  function lines(el) {
    var out = [], r = document.createRange(), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n;
    var box = el.getBoundingClientRect(), cs = getComputedStyle(el), left = box.left + px(cs.paddingLeft), right = box.right - px(cs.paddingRight);
    var rtl = /right$/.test(cs.textAlign) || (cs.direction === 'rtl' ? /^(start|justify|-webkit-auto)$/.test(cs.textAlign) : cs.textAlign === 'end');
    while ((n = w.nextNode())) {
      if (n.parentNode.closest && n.parentNode.closest('.ar-hy')) continue;   // the engine's hyphen; a baked one is drawn by CSS
      var re = /\S+/g, m;
      while ((m = re.exec(n.data))) {
        r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        var rs = r.getClientRects();
        for (var i = 0; i < rs.length; i++) {
          var q = rs[i]; if (!(q.width > 0)) continue;
          var mid = (q.top + q.bottom) / 2, L = null;
          for (var j = out.length - 1; j >= 0 && !L; j--) if (mid > out[j].top && mid < out[j].bottom) L = out[j];
          if (!L) { L = { top: q.top, bottom: q.bottom, words: [], lo: Infinity, hi: -Infinity }; out.push(L); }
          L.words.push(m[0]); L.lo = Math.min(L.lo, q.left); L.hi = Math.max(L.hi, q.right);
        }
      }
    }
    out.sort(function (a, b) { return a.top - b.top; });
    return out.map(function (L) { return { text: L.words.join(' '), width: rtl ? right - L.lo : L.hi - left }; });
  }

  // is the paragraph's own face one the page loaded, so readers get the same one?
  function webFont(el) {
    var fam = getComputedStyle(el).fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '').toLowerCase(), ok = false;
    document.fonts.forEach(function (f) { if (f.status === 'loaded' && f.family.replace(/^["']|["']$/g, '').toLowerCase() === fam) ok = true; });
    return ok;
  }

  // the set paragraph, read back against its text as written: where lines break, where a hyphen went, and the
  // tracking and word spacing each stretch of text was given. null when the two cannot be lined up
  function capture(el, T) {
    var at = 0, breaks = [], sp = [], bad = false, hy = false;
    (function walk(p) {
      for (var n = p.firstChild; n && !bad; n = n.nextSibling) {
        if (n.nodeType === 3) {
          if (T.substr(at, n.data.length) !== n.data) { bad = true; return; }
          var host = n.parentNode, base = host;
          while (base !== el && base.classList && (base.classList.contains('ar-fit') || base.classList.contains('ar-hand'))) base = base.parentNode;
          if (host !== base && /\S/.test(n.data)) {
            var c = getComputedStyle(host), b = getComputedStyle(base);
            var ls = c.letterSpacing !== b.letterSpacing ? px(c.letterSpacing).toFixed(3) + 'px' : null;
            var ws = c.wordSpacing !== b.wordSpacing ? px(c.wordSpacing).toFixed(3) + 'px' : null;
            if (ls || ws) sp.push({ a: at, b: at + n.data.length, ls: ls, ws: ws });
          }
          at += n.data.length;
        } else if (n.nodeType === 1) {
          if (n.classList.contains('ar-hy')) { hy = true; continue; }
          if (n.nodeName === 'BR' && n.classList.contains('ar-br')) {
            var eat = /\s/.test(T.charAt(at)) && !hy;              // the space the engine took out for its <br>
            breaks.push({ at: eat ? at + 1 : at, hy: hy }); if (eat) at++;
            hy = false; continue;
          }
          walk(n);
        }
      }
    })(el);
    return bad || at !== T.length ? null : { breaks: breaks, sp: sp };
  }

  // one width: set every paragraph as good-rag/engine would at runtime (they agree on a column edge), then read them back
  W.capture = function (opts) {
    var els = [].slice.call(document.querySelectorAll('[data-good-rag]')), out = [];
    var plain = els.map(function (el) { return el.innerHTML; });
    var info = els.map(function (el, i) {
      var o = { w: contentWidth(el), vw: innerWidth };
      if (opts.skip[i]) return o;
      var S = settings(el);
      if (S.width) { o.skip = 'it has a width setting, which changes its column'; return o; }
      if (S.hand && S.hand.length) { o.skip = 'it has tracking set by hand'; return o; }
      if (!opts.anyFont && !webFont(el)) { o.skip = 'its font (' + getComputedStyle(el).fontFamily.split(',')[0] + ') is not a web font the page loads, so readers may see another one'; return o; }
      var was = el.style.containerType; el.style.containerType = 'inline-size';
      var w2 = contentWidth(el); el.style.containerType = was;
      if (Math.abs(w2 - o.w) > 0.5) { o.skip = 'its width comes from its text (a float, inline block or flex item), so it cannot be a container'; return o; }
      o.S = S; o.T = el.textContent;
      return o;
    });
    els.forEach(function (el, i) { if (info[i].S) info[i].stats = E.apply(el, info[i].S); });
    els.forEach(function (el, i) {
      var o = info[i]; if (!o.S) { out.push(o); return; }
      var res = { w: o.w, vw: o.vw };
      if (o.stats) {
        var c = capture(el, o.T);
        if (!c) res.skip = 'its markup changed in a way that could not be read back';
        else { res.breaks = c.breaks; res.sp = c.sp; res.lines = lines(el); }
      } else res.none = true;                                       // left as it falls at this width
      out.push(res);
    });
    els.forEach(function (el, i) { E.restore(el); el.innerHTML = plain[i]; });
    return out;
  };

  // all widths into one paragraph: every break any width uses, each shown only by its own width's CSS
  W.combine = function (i, vars) {
    var el = document.querySelectorAll('[data-good-rag]')[i], c = el.cloneNode(false);
    c.innerHTML = el.__plain || el.innerHTML;
    var cuts = {}, j;
    vars.forEach(function (v) { v.breaks.forEach(function (b) { cuts[b.at] = 1; }); v.sp.forEach(function (s) { cuts[s.a] = cuts[s.b] = 1; }); });
    // split the text nodes at every cut
    var nodes = [], w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT), n, at = 0;
    while ((n = w.nextNode())) nodes.push(n);
    var pieces = [];
    nodes.forEach(function (n) {
      var start = at, len = n.data.length, cur = n, from = start;
      for (var x = start + 1; x < start + len; x++) if (cuts[x]) { var rest = cur.splitText(x - from); pieces.push({ n: cur, a: from, b: x }); cur = rest; from = x; }
      pieces.push({ n: cur, a: from, b: start + len });
      at += len;
    });
    // spacing: one class per distinct value in each width
    var rules = vars.map(function () { return []; });
    pieces.forEach(function (p) {
      var cls = [];
      vars.forEach(function (v, k) {
        for (var s = 0; s < v.sp.length; s++) {
          var S = v.sp[s]; if (!(p.a >= S.a && p.b <= S.b)) continue;
          var decl = (S.ls ? 'letter-spacing:' + S.ls + ';' : '') + (S.ws ? 'word-spacing:' + S.ws : '');
          var idx = rules[k].indexOf(decl); if (idx < 0) { idx = rules[k].length; rules[k].push(decl); }
          cls.push('_' + String.fromCharCode(97 + k) + idx); break;
        }
      });
      if (cls.length) {
        var span = document.createElement('span'); span.className = cls.join(' ');
        p.n.parentNode.insertBefore(span, p.n); span.appendChild(p.n);
      }
    });
    // breaks, last first so the offsets hold
    var marks = {};
    vars.forEach(function (v, k) { v.breaks.forEach(function (b) { var m = marks[b.at] = marks[b.at] || { br: [], hy: [] }; m.br.push(k); if (b.hy) m.hy.push(k); }); });
    var tag = function (ks) { return ks.map(function (k) { return '_' + String.fromCharCode(97 + k); }).join(' '); };
    Object.keys(marks).map(Number).sort(function (a, b) { return b - a; }).forEach(function (off) {
      var m = marks[off], p = null;
      for (j = 0; j < pieces.length; j++) if (pieces[j].a === off && pieces[j].b > off) { p = pieces[j]; break; }
      var before = p ? p.n : null, parent;
      if (!p) { for (j = pieces.length - 1; j >= 0; j--) if (pieces[j].b === off) { p = pieces[j]; break; } }
      var anchor = p.n.parentNode.nodeName === 'SPAN' && /^_/.test(p.n.parentNode.className) ? p.n.parentNode : p.n;
      parent = anchor.parentNode;
      var ref = before ? anchor : anchor.nextSibling;
      if (m.hy.length) { var h = document.createElement('span'); h.className = 'gr-h ' + tag(m.hy); parent.insertBefore(h, ref); }   // the hyphen is drawn by CSS: copied text and search engines get the word whole
      var br = document.createElement('br'); br.className = 'gr-b ' + tag(m.br); parent.insertBefore(br, ref);
    });
    // neighbours with the same classes become one span
    [].slice.call(c.querySelectorAll('span[class^="_"]')).forEach(function (s) {
      var n = s.nextSibling;
      if (n && n.nodeName === 'SPAN' && n.className === s.className) { while (s.firstChild) n.insertBefore(s.lastChild, n.firstChild); s.remove(); }
    });
    c.normalize();
    return { html: c.innerHTML, rules: rules };
  };

  // put the baked paragraph and its CSS on the page, as a reader would get them
  W.install = function (i, html, css, attrs) {
    var el = document.querySelectorAll('[data-good-rag]')[i];
    el.__plain = el.__plain || el.innerHTML;
    el.innerHTML = html;
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    var st = document.getElementById('gr-bake-css') || document.head.appendChild(Object.assign(document.createElement('style'), { id: 'gr-bake-css' }));
    st.textContent = css;
  };
  W.lines = function (i, width) {
    var el = document.querySelectorAll('[data-good-rag]')[i], cs = getComputedStyle(el);
    if (width) {
      var pad = cs.boxSizing === 'border-box' ? px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth) : 0;
      el.style.setProperty('width', (width + pad) + 'px', 'important'); el.style.setProperty('max-width', 'none', 'important'); el.style.setProperty('min-width', '0', 'important');
    }
    var L = lines(el), w = contentWidth(el);
    if (width) { el.style.removeProperty('width'); el.style.removeProperty('max-width'); el.style.removeProperty('min-width'); }
    return { lines: L, w: w };
  };
}

const ENGINE = () => {
  const src = readFileSync(new URL('./engine.mjs', import.meta.url), 'utf8').replace(/^export function /gm, 'function ')
  return `(function(){${src}\nwindow.__grEngine = { apply: apply, restore: restore };})()`
}

async function launch(opts) {
  if (opts.browser) return { browser: opts.browser, own: false }
  const tries = [createRequire(join(process.cwd(), 'noop.js')), createRequire(import.meta.url)]
  for (const name of ['playwright', 'playwright-core']) {
    for (const req of tries) {
      let path; try { path = req.resolve(name) } catch { continue }
      const pw = await import(pathToFileURL(path).href), chromium = pw.chromium || pw.default?.chromium
      return { browser: await chromium.launch({ args: ['--no-sandbox'] }), own: true }
    }
  }
  throw new Error('good-rag bake needs Playwright: npm i -D playwright && npx playwright install chromium')
}

function server(root, base) {
  const srv = http.createServer((req, res) => {
    let path
    try { path = decodeURIComponent(req.url.split('?')[0]) } catch { res.writeHead(400).end(); return }
    if (base && base !== '/' && path.startsWith(base)) path = '/' + path.slice(base.length)
    const file = normalize(join(root, path))
    if (!(file === normalize(root) || file.startsWith(normalize(root + sep)))) { res.writeHead(404).end(); return }
    const pick = [file, join(file, 'index.html'), file + '.html'].find((f) => { try { return statSync(f).isFile() } catch { return false } })
    if (!pick) { res.writeHead(404).end(); return }
    const type = TYPES[extname(pick).slice(1).toLowerCase()] || 'application/octet-stream'
    // the page as written: its own scripts do not run, so what is set is what the file holds
    res.writeHead(200, { 'content-type': type, ...(/html/.test(type) ? { 'content-security-policy': "script-src 'none'" } : {}) }).end(readFileSync(pick))
  })
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv)))
}

function htmlFiles(dir) {
  const out = []
  ;(function walk(d) {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (f.name.startsWith('.') || f.name === 'node_modules') continue
      const p = join(d, f.name)
      if (f.isDirectory()) walk(p)
      else if (/\.html?$/i.test(f.name)) out.push(p)
    }
  })(dir)
  return out.sort()
}

const BASE_CSS = '[data-good-rag-static]{container:good-rag/inline-size}.gr-b,.gr-h{display:none}.gr-h::after{content:"-"}'

const letter = (k) => String.fromCharCode(97 + k)
function cssOf(i, vs, rules, ranges) {
  const s = `[data-gr="${i}"] `
  return vs.map((v, k) => ranges[k] ? `@container good-rag (${ranges[k][0]}px <= width${ranges[k][1] < 1e5 ? ` < ${ranges[k][1]}px` : ''}){${s}._${letter(k)}{display:inline}${rules[k].map((d, j) => `${s}._${letter(k)}${j}{${d}}`).join('')}}` : '').join('')
}
// the same words on the same lines (a baked word may be split across spans: only the letters count), and the same edges
const bare = (t) => t.replace(/\s+/g, '')
const same = (a, b, edge) => a.length === b.length && a.every((l, j) => bare(l.text) === bare(b[j].text) && (!edge || Math.abs(l.width - b[j].width) < 1))
const r2 = (x) => Math.round(x * 100) / 100

/* one paragraph from all its widths. Each width's lines are checked against the engine's, the narrowest width each
   still fits is found, and the widths share the column out: a width keeps its lines up to `stretch` wider, or to the next
   width set; below it, down to where its lines still fit, unless the narrower one reaches. */
async function settle(page, i, vs, stretch) {
  const dropped = []
  for (;;) {
    const { html: inner, rules } = await page.evaluate(([i, vs]) => window.__grBake.combine(i, vs), [i, vs])
    const lo = [], bad = []
    for (let k = 0; k < vs.length; k++) {
      const v = vs[k], only = vs.map((_, j) => (j === k ? [0, 1e5] : null))
      await page.setViewportSize({ width: v.vw, height: 900 })
      await page.evaluate(([i, h, c]) => window.__grBake.install(i, h, c, { 'data-good-rag-static': '', 'data-gr': String(i) }), [i, inner, BASE_CSS + cssOf(i, vs, rules, only)])
      const here = await page.evaluate((i) => window.__grBake.lines(i), i)
      if (!same(here.lines, v.lines, true)) { bad.push(k); continue }
      // as narrow as the lines still fall the same; one pixel in hand for a reader's font that runs a little wide
      let x = Math.ceil(Math.max(...v.lines.map((l) => l.width))) + 1
      for (; x < v.w; x++) if (same((await page.evaluate(([i, w]) => window.__grBake.lines(i, w), [i, x])).lines, v.lines)) break
      lo[k] = Math.min(x, v.w)
    }
    if (bad.length) { bad.forEach((k) => dropped.push(vs[k].w)); vs = vs.filter((_, k) => !bad.includes(k)); if (!vs.length) return { vs, dropped }; continue }
    const ranges = vs.map((v, k) => {
      const prev = k ? vs[k - 1].w * (1 + stretch) : 0, next = k < vs.length - 1 ? vs[k + 1].w : Infinity
      const a = Math.max(lo[k], Math.min(prev, v.w)), b = Math.min(v.w * (1 + stretch), next)
      return b > a ? [r2(a), k === vs.length - 1 && stretch >= 1 ? 1e5 : r2(b)] : null
    })
    const css = cssOf(i, vs, rules, ranges)
    // last, every width with the real CSS: the one it was set at must show the engine's lines
    for (let k = 0; k < vs.length; k++) {
      await page.setViewportSize({ width: vs[k].vw, height: 900 })
      await page.evaluate(([i, h, c]) => window.__grBake.install(i, h, c, { 'data-good-rag-static': '', 'data-gr': String(i) }), [i, inner, BASE_CSS + css])
      if (!same((await page.evaluate((i) => window.__grBake.lines(i), i)).lines, vs[k].lines, true)) bad.push(k)
    }
    if (bad.length) { bad.forEach((k) => dropped.push(vs[k].w)); vs = vs.filter((_, k) => !bad.includes(k)); if (!vs.length) return { vs, dropped }; continue }
    await page.evaluate((i) => { const el = document.querySelectorAll('[data-good-rag]')[i]; el.innerHTML = el.__plain; el.removeAttribute('data-gr'); el.removeAttribute('data-good-rag-static') }, i)
    return { vs, inner, css, ranges, dropped }
  }
}

/**
 * Bake Good Rag into built HTML files. Changes the files in place.
 * @param {object} o
 * @param {string} o.dir        the built site (dist, out, build)
 * @param {string[]} [o.files]  only these HTML files (paths in dir); default: every .html in it
 * @param {number[]} [o.widths] screen widths to set the paragraphs at (CSS px)
 * @param {number} [o.stretch]  how much wider than the width it was set at a paragraph keeps the set lines, 0.05 = 5%
 * @param {boolean} [o.anyFont] bake paragraphs in a font the page does not load (a system font) as well
 * @param {string} [o.base]     the site's base path, when it is served below one (Astro base, Next basePath)
 * @param {(msg: string) => void} [o.log]
 */
export async function bake(o) {
  const dir = o.dir instanceof URL ? fileURLToPath(o.dir) : o.dir
  const widths = [...new Set(o.widths || WIDTHS)].sort((a, b) => a - b), stretch = o.stretch ?? 0.05, log = o.log || (() => {})
  const files = (o.files || htmlFiles(dir)).map((f) => (f.startsWith(dir) ? f : join(dir, f)))
  const report = { pages: [], paragraphs: 0, baked: 0, skipped: [] }
  const work = files.map((f) => ({ f, html: readFileSync(f, 'utf8') })).filter((x) => findMarked(x.html).length)
  if (!work.length) { log('good-rag: no [data-good-rag] paragraphs found'); return report }
  const srv = await server(dir, o.base), { browser, own } = await launch(o), engine = ENGINE()
  try {
    for (const { f, html } of work) {
      const marks = findMarked(html), rel = relative(dir, f).split(sep).join('/')
      const url = `http://127.0.0.1:${srv.address().port}${(o.base || '/').replace(/\/?$/, '/')}${rel}`
      const ctx = await browser.newContext({ viewport: { width: widths[0], height: 900 } })
      const page = await ctx.newPage()
      await page.goto(url, { waitUntil: 'load' })
      await page.evaluate(() => document.fonts.ready.then(() => 0))
      await page.evaluate(engine); await page.evaluate(inPage)
      // the paragraphs in the file and on the page must be the same ones, in the same order
      const texts = await page.evaluate((inner) => {
        const els = document.querySelectorAll('[data-good-rag]'), t = document.createElement('template')
        return inner.map((s, i) => { t.innerHTML = s; return els[i] ? t.content.textContent === els[i].textContent : false }).concat(els.length)
      }, marks.map((m) => html.slice(m.openEnd, m.innerEnd)))
      const count = texts.pop(), skip = marks.map((_, i) => !texts[i])
      const why = skip.map((s) => (s ? 'it could not be matched to the HTML file (an unclosed tag, or a script that changes it)' : null))
      if (count !== marks.length) { report.skipped.push({ file: rel, why: `the page has ${count} [data-good-rag] elements and the file ${marks.length}` }); await ctx.close(); continue }
      // set every paragraph at every width
      const vars = marks.map(() => [])
      for (const vw of widths) {
        await page.setViewportSize({ width: vw, height: 900 })
        const got = await page.evaluate(([s, any]) => window.__grBake.capture({ skip: s, anyFont: any }), [skip.map((s, i) => s || !!why[i]), !!o.anyFont])
          .catch((e) => { throw new Error(`${rel} at ${vw}px: ${e.message}`) })
        got.forEach((g, i) => {
          if (g.skip && !why[i]) { why[i] = g.skip; return }
          if (!g.lines || vars[i].some((v) => Math.abs(v.w - g.w) < 0.5)) return
          vars[i].push(g)
        })
      }
      // one paragraph from all its widths; check each width against the engine, and find how narrow each can go
      const out = []
      for (let i = 0; i < marks.length; i++) {
        report.paragraphs++
        if (why[i] || !vars[i].length) { if (why[i]) report.skipped.push({ file: rel, paragraph: i, why: why[i] }); out.push(null); continue }
        const r = await settle(page, i, vars[i].sort((a, b) => a.w - b.w).slice(0, 26), stretch)
        r.dropped.forEach((w) => report.skipped.push({ file: rel, paragraph: i, width: Math.round(w), why: 'the baked lines did not match the engine’s' }))
        if (!r.vs.length) { out.push(null); continue }
        out.push(r); report.baked++
      }
      await ctx.close()
      // write the file: each paragraph's inside and its opening tag, then the CSS before </head>
      let next = html, rules = ''
      for (let i = marks.length - 1; i >= 0; i--) {
        const m = marks[i], b = out[i]; if (!b) continue
        const S = unq(m.attr.value), a = ` data-good-rag-static="${q(S)}" data-gr="${i}" data-gr-lines="${b.vs.map((v) => v.lines.length).join(' ')}"`
        next = next.slice(0, m.attr.start - 1) + a + next.slice(m.attr.end, m.openEnd) + b.inner + next.slice(m.innerEnd)
      }
      out.forEach((b) => { if (b) rules += b.css })
      if (rules) {
        const style = `<style data-good-rag-static>${BASE_CSS}${rules}</style>`
        const head = next.search(/<\/head\s*>/i)
        next = head >= 0 ? next.slice(0, head) + style + next.slice(head) : style + next
        writeFileSync(f, next)
      }
      report.pages.push({ file: rel, paragraphs: marks.length, baked: out.filter(Boolean).length, ranges: out.map((b) => b && b.ranges) })
      log(`good-rag: ${rel}: ${out.filter(Boolean).length} of ${marks.length} paragraphs baked`)
    }
  } finally {
    if (own) await browser.close()
    srv.close()
  }
  for (const s of report.skipped) log(`good-rag: left ${s.file}${s.paragraph !== undefined ? ` paragraph ${s.paragraph + 1}` : ''}${s.width ? ` at ${s.width}px` : ''} to wrap by itself: ${s.why}`)
  return report
}
