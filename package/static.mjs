// Optional guard for pages baked with good-rag/bake. It runs nothing until the page is idle, then checks that each baked
// paragraph shows as many lines as it was set with. When it does not (the web font failed and a fallback is showing, or
// a user stylesheet changed the size) it takes the baked breaks off that paragraph, so it wraps as it would without Good
// Rag rather than with breaks set for another font. No measuring on load, no layout before the first paint.
//
//   <script type="module">import 'good-rag/static'</script>
const SEL = '[data-good-rag-static][data-gr]'

function lineCount(el) {
  const r = document.createRange(); r.selectNodeContents(el)
  let n = 0, last = -Infinity
  for (const q of r.getClientRects()) if (q.width > 0 && q.top >= last - 1) { if (q.top > last + 1) n++; last = Math.max(last, q.bottom - 1) }
  return n
}

// which of the paragraph's sets is showing: the one whose breaks are exactly those displayed. A break several widths
// share carries all their classes, so its first class need not be the one showing
function shown(el) {
  const brs = [...el.querySelectorAll('br.gr-b')], on = brs.map((br) => getComputedStyle(br).display !== 'none')
  const k = on.includes(true) && [...brs[on.indexOf(true)].classList].find((c) => /^_[a-z]$/.test(c) && brs.every((br, j) => on[j] === br.classList.contains(c)))
  return k ? k.charCodeAt(1) - 97 : -1
}

export function check(root = document) {
  let off = 0
  for (const el of root.querySelectorAll(SEL)) {
    const k = shown(el), want = (el.getAttribute('data-gr-lines') || '').split(' ').map(Number)
    if (k < 0 || !want[k]) continue
    if (lineCount(el) !== want[k]) { el.removeAttribute('data-gr'); off++ }
  }
  return off
}

if (typeof document !== 'undefined') {
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200))
  const later = () => idle(() => check(), { timeout: 2000 })
  document.fonts ? document.fonts.ready.then(later) : later()
  // after a font arrives late, or a width the page was not set at
  document.fonts?.addEventListener?.('loadingdone', later)
  let t; addEventListener('resize', () => { clearTimeout(t); t = setTimeout(later, 300) })
}
