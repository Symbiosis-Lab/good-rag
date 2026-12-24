# Good Rag

[goodrag.design](https://goodrag.design) · [npm](https://www.npmjs.com/package/good-rag)

**Good Rag is a typesetting tool for print and web.** It marks awkward rags and short last lines (widows) in red, then adjusts line breaks, letter spacing, and word spacing within the limits you set. The result is a more balanced paragraph that keeps its naturally ragged edge and every word you wrote.

## Use it

In your website's folder:

```sh
npx good-rag@latest
```

- **An npm project** (Vite, React, Vue, Svelte, Next.js): it installs itself and adds one line, `import 'good-rag/dev'`, to the file that starts your site. It tells you which file. Then start your site as usual.
- **A folder of HTML files**: it shows you the folder with Good Rag on. No files are changed.

Anything else (WordPress, Rails, Django, PHP, Astro, Nuxt, Webflow exports): start your site the way you always do, then give it the port number. No files are changed.

```sh
npx good-rag@latest 3000
```

`pnpm dlx good-rag@latest`, `yarn dlx good-rag@latest` and `bunx good-rag@latest` do the same.

**To update**, run the same command again. The panel tells you when there is a newer version: once a day it asks npm for the latest version number, and sends nothing about you or your site.

Poor rags and widows are marked in red, and a small button shows how many there are. Click it to open the panel. The marks update as you edit. Paragraphs you broke by hand, with `<br>` or one `<span>` per line, count as one paragraph.

### By hand

`npm install good-rag`, then add `import 'good-rag/dev'`:

- **Vite, React, Vue, Svelte**: the top of your main file, such as `src/main.jsx`
- **Next.js 15.3 and up**: `instrumentation-client.js`, next to `package.json` (or in `src`)
- **Astro**: `<script>import 'good-rag/dev'</script>` in your layout
- **Plain HTML**: `<script type="module" src="/node_modules/good-rag/dev.mjs"></script>`

To turn it off, delete the line.

It only runs on local addresses. On your live site it does nothing.

## The panel

- **Fix next** and **Fix all** set the marked paragraphs. Cmd+Z takes it back.
- Click any paragraph to adjust it.
- **Adjustments** holds the limits for tracking and word spacing, line breaks and hyphenation.
- **Analysis** shows how long each line is, and what was done to it.
- **Copy changes** copies a note with the exact setting for this paragraph, or for every paragraph you changed on the page.

## Keep the fixes

The panel only changes the page in your browser. To keep a fix, press **Copy changes** and paste it to Claude Code, Cursor or another agent. Or add the setting yourself:

```jsx
import { useGoodRag } from 'good-rag/react'

function Intro() {
  const ref = useGoodRag('Intro')
  return <p ref={ref}>...</p>
}
```

```html
<p data-good-rag>...</p>
<script src="/goodrag.js" defer></script>
```

`goodrag.js` only sets the paragraphs: it waits for your fonts, so `defer` holds nothing back. The panel is a separate file, `goodrag-panel.js`, that loads only when you ask for it (`good-rag/dev`, `<GoodRagRoot />`, `data-dev` on the script tag, or `?goodrag` in the address, which fetches it from beside `goodrag.js`).

Paragraphs are set again when their width changes. In React, keep the paragraph's text static, or give the element a `key` that changes with the text.

### Set a paragraph yourself

If your site already knows when to set a paragraph, import the engine on its own. It uses the same settings and line breaks as the panel. Importing it leaves the page alone.

```js
import { apply, restore } from 'good-rag/engine'

const intro = document.querySelector('.intro')
await document.fonts.ready
apply(intro, { track: 10 })
```

Call `apply` again when the column width or font changes. Paragraphs in the same column can adjust one another’s line endings. Call `restore(intro)` before replacing the text. Both functions rebuild the contents of the paragraph, so use them on static text.

### Set it at build time

`goodrag.js` sets every paragraph in the reader's browser: it measures each one after the fonts load, and again when the width changes. On a long page that is real work for a phone. Good Rag can do it once, when you build the site, instead. Your pages then ship with the line breaks and spacing already in the HTML, and no Good Rag script at all.

```sh
npm i -D good-rag playwright && npx playwright install chromium
npx good-rag bake dist            # after your build: dist, out, build, _site...
```

It opens each built page in a headless Chromium with your fonts, sets every `data-good-rag` paragraph with the same engine as `good-rag/engine` at a few screen widths, from 320 to 1280, and writes the result into the files. It changes only the inside of those paragraphs and adds one `<style>` before `</head>`. CSS container queries pick the set that fits the paragraph's width, so the page measures nothing. Before it writes anything, it checks each set against the engine's own lines at the width it was made for. Running it again does nothing.

In Astro:

```js
// astro.config.mjs
import goodRag from 'good-rag/astro'

export default defineConfig({ integrations: [goodRag()] })
```

Anywhere else, after the build (Next.js with `output: 'export'`, Vite, Eleventy, Hugo):

```js
import { bake } from 'good-rag/bake'
await bake({ dir: 'dist', log: console.log })
```

| option | | |
|---|---|---|
| `widths` | `--widths 360,390,768` | screen widths to set at; the default covers common phones, a tablet and a laptop |
| `stretch` | `--stretch 0.05` | how much wider than its width a set is kept; past that the paragraph wraps as usual |
| `base` | `--base /docs/` | when the site is served below a path; the Astro integration reads it from your config |
| `anyFont` | `--any-font` | also set paragraphs in a font the page does not load (see below) |

Good to know:

- **Fonts.** A set is only right in the font it was measured in. Paragraphs are set only when their font is a web font the page loads, so readers get the same one. A system font differs from one computer to the next, so those paragraphs are left alone unless you pass `--any-font`. While a web font is still loading with `font-display: swap`, the fallback shows the baked breaks for a moment, so preload the font. If a reader never gets it (blocked, or a stylesheet of their own), add `<script type="module">import 'good-rag/static'</script>`: once the page is idle it compares each paragraph's line count with the baked one, and takes the breaks off any paragraph where they differ.
- **Widths.** Between and past the widths it was set at, a paragraph keeps the nearest narrower set while it still fits, then wraps as it would without Good Rag. Nothing runs past the column. Paragraphs in a fixed-width column are the same at most screen widths, so a few cover nearly every reader.
- **What it leaves alone**, to wrap as usual: paragraphs with a `width` setting or tracking set by hand in the panel, paragraphs whose width comes from their text (floats, inline blocks), and any it cannot match up with the HTML file. It says which, and why.
- **Text that changes on the page**, such as React components that render again with new text, cannot be baked. Use `good-rag/engine` for those.
- **Languages** are set as at runtime: it keeps what the engine did.
- The HTML gets larger: a 1,100-word article went from 3 to 17 KB gzipped, still well under `goodrag.js` at 40 KB. Container queries need Chrome 105, Safari 16 or Firefox 110; older browsers wrap the text as usual.

## Settings

All optional. For example, `<p data-good-rag='{"track":10}'>` keeps the tracking changes smaller.

| key | values | |
|---|---|---|
| `track` | 0 to 20 | tracking limit, plus or minus, in 1/1000 em |
| `space` | 0 to 20 | word spacing limit, plus or minus, in % |
| `inset` | 0 to 16 | how far the column’s right edge may move in, in % of its width; 0 keeps it where your page puts it. Paragraphs in one column share an edge, so the smallest value holds for all of them |
| `softBreaks` | `true`, `false` | move words to the next line |
| `hyph` | `true`, `false` | English hyphenation, only to close a real gap, never on capitalised words |

Neighbouring lines always aim to end at visibly different points, so a paragraph reads as a right rag, never as justified. Chinese and Japanese are the exception, below.

Lists are never marked or changed by Fix all: `li`, `dl`, and lists typed as lines that start with a number or a bullet. Click one to set it anyway. Every item still starts on its own line.

## Languages

Checked in more than 50 languages, at 31 column widths each for most of them: no text changed, nothing past the column. It works with languages that put spaces between words, and with Chinese, Japanese, Thai, Lao, Khmer, Burmese and Tibetan, which do not. Small words stay with the word they belong to in about 40 languages, such as "в" in Russian, "z" in Polish and "la" in French. No native speaker has reviewed the rules yet; corrections are welcome. Set `lang` on the page or the paragraph so the right rules are used. Chinese and Japanese characters are all one width, so their lines are left as they fall, nearly even. Good Rag steps in only when a long Latin word leaves a hole, one character is stranded on the last line, or a number is parted from its unit. Chinese and Japanese lines never start with a closing mark or end with an opening one. Right-to-left text is ragged on the left. Arabic letters are never tracked. Hyphenation is English only.

## Work on it

```sh
sh build.sh
node package/cli.mjs path/to/a/folder-of-html
```

| | |
|---|---|
| `src/rag-core.jsxinc` | the line-breaking core |
| `src/engine.js` | language rules, evening out the lines, settings |
| `src/runtime.js` | measuring text and placing breaks in the browser |
| `src/check.js` | finds poor rags and widows, draws the red pen |
| `src/page.js` | `goodrag.js` on a page: registers `data-good-rag` paragraphs and sets them again when their width changes |
| `src/panel.js` | the panel, in `goodrag-panel.js`, built on `page.js` |
| `package/bake.mjs` | build time: sets the paragraphs in Chromium and writes them into the HTML |
| `package/` | what goes to npm |
| `extension/` | the Chrome extension: load it unpacked at `chrome://extensions` |

No dependencies. Edit `src/`, then run `sh build.sh`; this builds `package/goodrag.js`, `package/goodrag-panel.js` (both minified with esbuild through `npx` when it can be fetched; `MINIFY=off sh build.sh` leaves them readable), `extension/goodrag.js` (the two together, readable) and `package/engine.mjs`. Serve the repository with `python3 -m http.server` and open `/test/engine.html` to compare the two imports. `node test/core-test.js` prints the core's line breaks. `node test/bake-test.mjs` bakes a small page in Chromium and checks it against the engine; it needs Playwright (`npm i --no-save playwright && npx playwright install chromium`).

**Is your language set wrong?** Open an issue with the text, the column width and a screenshot. The rules for small words are in `SMALL`, in `src/engine.js`.

**Known limit:** paragraphs with a drop cap are often left as they are.

## Who made this

**[Jean Chen](https://jeanxcrj.com)** designed Good Rag, tuned its line breaks and spacing, and benchmarked the results across 240+ paragraph settings. Claude, Anthropic’s AI model, wrote the code, and a few of Jean’s developer friends reviewed it.

If you try Good Rag and a paragraph comes out looking weird, [open an issue](https://github.com/jeanxcrj/good-rag/issues) with an example. Pull requests are welcome, too.

Good Rag uses Liang’s TeX hyphenation patterns for US English. The red pen lettering is Red Pen Notes, also designed by Jean.

Released under the MIT License.
