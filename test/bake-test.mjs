// node test/bake-test.mjs        (needs Playwright: npm i --no-save playwright && npx playwright install chromium)
// Bakes a small page and checks that, with no script on the page, the paragraphs fall exactly as good-rag/engine sets them.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pkg = fileURLToPath(new URL('../package/', import.meta.url))
const { bake, findMarked } = await import(pathToFileURL(join(pkg, 'bake.mjs')).href)

/* ---- finding the paragraphs ---- */
{
  const html = `<!doctype html><head><title><p data-good-rag>no</p></title><script>"<p data-good-rag>no</p>"</script></head>
<!-- <p data-good-rag>no</p> --><div class="a>b"><p title='x>y' data-good-rag='{"track":10}'>One <em>two</em><br> three</p></div>
<p data-good-rag>open<section><p data-good-rag="">last</p>`
  const m = findMarked(html)
  assert.equal(m.length, 2, 'only the real, closed paragraphs')
  assert.equal(html.slice(m[0].openEnd, m[0].innerEnd), 'One <em>two</em><br> three')
  assert.equal(m[0].attr.value, '{"track":10}')
  assert.equal(html.slice(m[0].attr.start, m[0].attr.end), `data-good-rag='{"track":10}'`)
  assert.equal(html.slice(m[1].openEnd, m[1].innerEnd), 'last')
}

/* ---- baking a page ---- */
let pw
for (const from of [join(process.cwd(), 'x.js'), fileURLToPath(import.meta.url)]) { try { pw = await import(pathToFileURL(createRequire(from).resolve('playwright')).href); break } catch {} }
if (!pw) { console.log('Skipped the browser part: Playwright is not installed (npm i --no-save playwright)'); process.exit(0) }
const chromium = pw.chromium || pw.default.chromium

const TEXT = [
  'The ferry left the harbour a little after six, when the light was still flat and the gulls had not yet given up on the fishing boats. Most of the passengers were people who made the crossing every day, and they had their places.',
  'I had come for the island’s printing museum, which a friend had described as the most beautiful small collection of type in the country. It occupies a former customs house at the end of the pier, three rooms of cases and presses.',
  'The curator, a retired compositor, met me at the door with ink on his cuffs. He had worked for forty years at a newspaper on the mainland, first as an apprentice who swept the floor and sorted spilled type, later as the man who decided where every line of the front page would break.',
]
const page = (body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>body{margin:0;font:17px/1.5 serif}main{max-width:32rem;margin:auto;padding:0 20px}</style>
</head><body><main>
${body}
</main></body></html>
`
const body = [
  `<p data-good-rag>${TEXT[0]}</p>`,
  `<p class="lede" data-good-rag='{"hyph":true,"track":12}'>${TEXT[1]}</p>`,
  `<p data-good-rag='{"width":300}'>${TEXT[2]}</p>`,                 // a width setting: left alone
  `<p>${TEXT[2]}</p>`,
].join('\n')
const WIDTHS = [360, 412, 768]
// the guard's check alone: its own run when the page is idle would race the calls below
const guard = readFileSync(join(pkg, 'static.mjs'), 'utf8').replace(/^export function/m, 'function').replace(/^if \(typeof document[\s\S]*/m, '') + '\nwindow.__check = check'

const dir = mkdtempSync(join(tmpdir(), 'good-rag-bake-'))
const browser = await chromium.launch({ args: ['--no-sandbox'] })
try {
  writeFileSync(join(dir, 'index.html'), page(body))
  writeFileSync(join(dir, 'system.html'), page(body))
  const before = readFileSync(join(dir, 'index.html'), 'utf8')

  // a system font is not baked unless asked
  const sys = await bake({ dir, files: ['system.html'], widths: WIDTHS, browser })
  assert.equal(sys.baked, 0)
  assert.ok(sys.skipped.some((s) => /not a web font/.test(s.why)))
  assert.equal(readFileSync(join(dir, 'system.html'), 'utf8'), before, 'nothing baked, nothing written')

  const r = await bake({ dir, files: ['index.html'], widths: WIDTHS, anyFont: true, browser })
  assert.equal(r.paragraphs, 3)
  assert.equal(r.baked, 2)
  assert.ok(r.skipped.some((s) => s.paragraph === 2 && /width setting/.test(s.why)))
  const after = readFileSync(join(dir, 'index.html'), 'utf8')

  // every byte outside the baked paragraphs and the one style tag is as it was
  assert.equal((after.match(/<style data-good-rag-static>/g) || []).length, 1)
  const strip = (h) => h.replace(/<style data-good-rag-static>[\s\S]*?<\/style>/, '').replace(/<p ([^>]*?)data-good-rag(-static)?(="[^"]*"|='[^']*')?[^>]*>[\s\S]*?<\/p>/g, '<p>')
  assert.equal(strip(after), strip(before))
  assert.ok(after.includes(`<p data-good-rag='{"width":300}'>${TEXT[2]}</p>`), 'the skipped paragraph is untouched')
  assert.ok(after.includes('data-good-rag-static="{&quot;hyph&quot;:true,&quot;track&quot;:12}"'), 'its settings are kept')

  // baking again changes nothing
  const again = await bake({ dir, files: ['index.html'], widths: WIDTHS, anyFont: true, browser })
  assert.equal(again.paragraphs, 1)                                  // only the one it left
  assert.equal(again.baked, 0)
  assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), after)

  // with no script at all, the baked page falls as the engine sets the original at each width
  // good-rag/engine as a plain script (a page opened from a file cannot import a module)
  const engine = readFileSync(join(pkg, 'engine.mjs'), 'utf8').replace(/^export function /gm, 'function ') + '\nwindow.E = { apply }'
  writeFileSync(join(dir, 'before.html'), before)
  const lines = () => [...document.querySelectorAll('main p')].slice(0, 2).map((el) => {
    const out = [], r = document.createRange(), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n; (n = w.nextNode());) {
      if (n.parentNode.closest('.ar-hy')) continue
      for (const m of n.data.matchAll(/\S+/g)) {
        r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length)
        for (const q of r.getClientRects()) {
          if (!(q.width > 0)) continue
          let L = out.find((l) => Math.abs(l.top - q.top) < 2)
          if (!L) out.push((L = { top: q.top, words: [], right: 0 }))
          L.words.push(m[0]); L.right = Math.max(L.right, q.right)
        }
      }
    }
    return out.map((l) => [l.words.join(''), l.right])   // a word may be split across spans: only the letters count
  })
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } }), p = await ctx.newPage()
    await p.goto(pathToFileURL(join(dir, 'before.html')).href)
    await p.evaluate(() => document.fonts.ready.then(() => 0))
    await p.addScriptTag({ content: engine })
    await p.evaluate(() => document.querySelectorAll('[data-good-rag]').forEach((el) => window.E.apply(el, JSON.parse(el.getAttribute('data-good-rag') || '{}'))))
    const set = await p.evaluate(lines)
    await p.goto(pathToFileURL(join(dir, 'index.html')).href)
    await p.evaluate(() => document.fonts.ready.then(() => 0))
    const baked = await p.evaluate(lines)
    // the same words on each line, and the same right edge to within a pixel
    assert.deepEqual(baked.map((p) => p.map((l) => l[0])), set.map((p) => p.map((l) => l[0])), `lines at ${width}px`)
    baked.forEach((p, i) => p.forEach((l, j) => assert.ok(Math.abs(l[1] - set[i][j][1]) < 1, `edge of line ${j + 1} at ${width}px`)))
    assert.ok(set[0].length > 2, 'a real paragraph')
    // the reader gets the text as written: no breaks, hyphens or spaces added or lost
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('main p')].slice(0, 2).map((el) => el.textContent)), TEXT.slice(0, 2))
    // between the widths it was set at, and below them, it still reads: the text stays inside its column
    for (const w of [width + 7, width - 5, 250]) {
      await p.setViewportSize({ width: w, height: 800 })
      assert.ok(await p.evaluate(() => [...document.querySelectorAll('[data-gr]')].every((el) => {
        const r = document.createRange(), box = el.getBoundingClientRect(); r.selectNodeContents(el)
        return [...r.getClientRects()].every((q) => q.right <= box.right + 1)
      })), `nothing runs out of the column at ${w}px`)
    }
    // the guard: with another font the baked lines no longer fit, and it takes them off
    await p.setViewportSize({ width, height: 800 })
    await p.addScriptTag({ content: guard })
    assert.equal(await p.evaluate(() => window.__check()), 0, 'as baked, nothing to take off')
    await p.addStyleTag({ content: 'main p{font-family:monospace}' })
    assert.equal(await p.evaluate(() => window.__check()), 2)
    assert.equal(await p.evaluate(() => document.querySelectorAll('[data-gr]').length), 0)
    await ctx.close()
  }

  // a break two widths share carries both their classes: the guard reads the set that is showing, not the first class
  {
    const ctx = await browser.newContext(), p = await ctx.newPage()
    await p.setContent(`<style>[data-good-rag-static]{container:good-rag/inline-size}.gr-b{display:none}@container good-rag (0px <= width){[data-gr="0"] ._b{display:inline}}</style>
<p data-good-rag-static data-gr="0" data-gr-lines="3 2" style="width:20em;font:16px/1.5 serif">One two<br class="gr-b _a _b">three four<br class="gr-b _a">five six</p>`)
    await p.addScriptTag({ content: guard })
    assert.equal(await p.evaluate(() => window.__check()), 0, 'the second set shows its 2 lines: nothing to take off')
    await p.addStyleTag({ content: 'p{width:1em!important}' })
    assert.equal(await p.evaluate(() => window.__check()), 1, 'squeezed to more lines, it is taken off')
    await ctx.close()
  }
} finally {
  await browser.close()
  rmSync(dir, { recursive: true, force: true })
}
console.log('Passed')
