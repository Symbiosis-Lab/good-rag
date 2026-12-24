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
<script src="/goodrag.js"></script>
```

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
| `src/panel.js` | the panel |
| `package/` | what goes to npm |
| `extension/` | the Chrome extension: load it unpacked at `chrome://extensions` |

No dependencies. Edit `src/`, then run `sh build.sh`; this builds both copies of `goodrag.js` and `package/engine.mjs`. Serve the repository with `python3 -m http.server` and open `/test/engine.html` to compare the two imports.

**Is your language set wrong?** Open an issue with the text, the column width and a screenshot. The rules for small words are in `SMALL`, in `src/engine.js`.

**Known limit:** paragraphs with a drop cap are often left as they are.

## Who made this

**[Jean Chen](https://jeanxcrj.com)** designed Good Rag, tuned its line breaks and spacing, and benchmarked the results across 240+ paragraph settings. Claude, Anthropic’s AI model, wrote the code, and a few of Jean’s developer friends reviewed it.

If you try Good Rag and a paragraph comes out looking weird, [open an issue](https://github.com/jeanxcrj/good-rag/issues) with an example. Pull requests are welcome, too.

Good Rag uses Liang’s TeX hyphenation patterns for US English. The red pen lettering is Red Pen Notes, also designed by Jean.

Released under the MIT License.
