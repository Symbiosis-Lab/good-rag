// import 'good-rag/dev'
// On your own machine: checks the page you are building and marks poor rags and widows in red pen.
// Anywhere else it does nothing, and the tool itself is never downloaded.
const VERSION = '0.4.5'      // written by web/build.sh
const here = typeof window !== 'undefined' ? location.hostname : ''
const local = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$|\.(localhost|local|test)$/.test(here)

if (local && !window.__goodRagDev) {
  window.__goodRagDev = true
  // a page that already loads Good Rag keeps its own copy: two would each think the other's lines are the original
  // once a day, asks npm for the newest version number, so the panel can say when there is one. Nothing about you or your site is sent
  const news = async () => {
    if (!window.GoodRag.update) return
    const KEY = 'good-rag-latest'
    let seen = null
    try { seen = JSON.parse(localStorage.getItem(KEY)) } catch {}
    if (!seen || !(Date.now() - seen.at < 864e5)) {
      const r = await fetch('https://registry.npmjs.org/good-rag/latest', { credentials: 'omit', referrerPolicy: 'no-referrer' })
      seen = { at: Date.now(), v: r.ok ? (await r.json()).version : VERSION }
      try { localStorage.setItem(KEY, JSON.stringify(seen)) } catch {}
    }
    const n = (v) => String(v).split('.').map(Number), a = n(seen.v), b = n(VERSION), i = a.findIndex((x, k) => x !== b[k])
    const port = new URL(import.meta.url).searchParams.get('port')        // set when you look at a running site through npx good-rag 3000
    if (i >= 0 && a[i] > b[i]) window.GoodRag.update(seen.v, 'npx good-rag@latest' + (/^\d+$/.test(port || '') ? ' ' + port : ''))
  }
  // goodrag.js sets the page (the site's own copy, when it loads one); the panel comes on top of it, only here
  const open = () => (window.GoodRag ? Promise.resolve() : import('./goodrag.js'))
    .then(() => window.GoodRag.open || import('./goodrag-panel.js')).then(() => {
    // collapsed, with the count on it: links and text on your page keep working until you open it
    if (!document.querySelector('good-rag-panel')) window.GoodRag.open({ mini: true })
    return news()
  }).catch(() => {})
  // after the framework has taken over the page, so the panel is never mistaken for your markup
  const soon = () => setTimeout(open, 300)
  if (document.readyState === 'complete') soon()
  else addEventListener('load', soon, { once: true })
}
