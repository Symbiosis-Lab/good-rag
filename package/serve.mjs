// Shows any site with Good Rag on, without changing its files: a folder of HTML, or a dev server that is already running.
import http from 'node:http'
import net from 'node:net'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const BASE = '/__good-rag/'
let TAG = `<script type="module" src="${BASE}dev.mjs"></script>`
const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', xml: 'application/xml', wasm: 'application/wasm' }

// only whole pages, never the fragments some sites fetch; bytes in, bytes out, so any encoding survives
function add(buf) {
  const s = buf.toString('latin1')
  if (!/<!doctype html|<html[\s>]|<body[\s>]/i.test(s)) return buf
  const i = s.toLowerCase().lastIndexOf('</body>')
  return Buffer.from(i < 0 ? s + TAG : s.slice(0, i) + TAG + s.slice(i), 'latin1')
}

function own(req, res) {                                        // Good Rag's own files
  const name = req.url.split('?')[0].slice(BASE.length)
  if (!['dev.mjs', 'goodrag.js', 'goodrag-panel.js'].includes(name)) { res.writeHead(404).end(); return }
  res.writeHead(200, { 'content-type': TYPES.js, 'cache-control': 'no-store' }).end(readFileSync(join(here, name)))
}

function folder(root) {
  const isFile = (f) => { try { return statSync(f).isFile() } catch { return false } }
  return (req, res) => {
    let path
    try { path = decodeURIComponent(req.url.split('?')[0]) } catch { res.writeHead(400).end(); return }
    const base = normalize(join(root, path))
    const hidden = path.split(/[\\/]/).some((p) => p.startsWith('.') && p !== '.well-known')
    const inside = base === normalize(root) || base.startsWith(normalize(root + sep))
    if (!inside || hidden || path.includes('\0')) { res.writeHead(404).end('Not found'); return }
    const dir = (() => { try { return statSync(base).isDirectory() } catch { return false } })()
    if (dir && !path.endsWith('/')) { res.writeHead(302, { location: path.replace(/^\/+/, '/').split('/').map(encodeURIComponent).join('/') + '/' }).end(); return }
    const file = [dir ? join(base, 'index.html') : base, base + '.html'].find(isFile)
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return }
    const type = TYPES[extname(file).slice(1).toLowerCase()] || 'application/octet-stream'
    const head = { 'content-type': type, 'cache-control': 'no-store' }
    if (type.startsWith('text/html')) { const b = add(readFileSync(file)); res.writeHead(200, { ...head, 'content-length': b.length }).end(req.method === 'HEAD' ? undefined : b); return }
    const size = statSync(file).size
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')                   // video players ask for pieces
    let a = 0, z = size - 1, code = 200
    if (m && (m[1] || m[2])) {
      a = m[1] ? +m[1] : Math.max(0, size - +m[2]); z = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1
      if (a > z) { res.writeHead(416, { 'content-range': `bytes */${size}` }).end(); return }
      code = 206; head['content-range'] = `bytes ${a}-${z}/${size}`
    }
    res.writeHead(code, { ...head, 'accept-ranges': 'bytes', 'content-length': size ? z - a + 1 : 0 })
    if (req.method === 'HEAD' || !size) { res.end(); return }
    createReadStream(file, { start: a, end: z }).on('error', () => res.destroy()).pipe(res)
  }
}

// what the site's own server should see: itself, not us
function ask(req, to) {
  const h = { ...req.headers, host: to.host }
  if (h.origin) h.origin = to.origin
  if (h.referer) { try { const r = new URL(h.referer); h.referer = to.origin + r.pathname + r.search } catch { delete h.referer } }
  return h
}

function running(to) {
  return (req, res) => {
    const up = http.request({ hostname: to.hostname, port: to.port || 80, path: req.url, method: req.method, headers: { ...ask(req, to), 'accept-encoding': 'identity' } }, (r) => {
      const h = { ...r.headers }
      if (h.location) h.location = h.location.startsWith(to.origin) ? h.location.slice(to.origin.length) || '/' : h.location
      const page = /text\/html/i.test(h['content-type'] || '') && !h['content-encoding'] && req.method !== 'HEAD'
      if (!page) { res.writeHead(r.statusCode, h); r.pipe(res); return }
      const parts = []
      r.on('data', (d) => parts.push(d)).on('error', () => res.destroy()).on('end', () => {
        const b = add(Buffer.concat(parts))
        delete h['content-security-policy']; delete h['transfer-encoding']; delete h.etag; h['content-length'] = b.length
        res.writeHead(r.statusCode, h).end(b)
      })
    })
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end(`Good Rag could not reach ${to.origin}. Is your site still running?`) })
    res.on('close', () => up.destroy())
    req.pipe(up)
  }
}

export function serve({ root, to, port = 4747 }) {
  if (to && /^\d+$/.test(to.port)) TAG = TAG.replace('dev.mjs', `dev.mjs?port=${to.port}`)
  const site = to ? running(to) : folder(root)
  const server = http.createServer((req, res) => (req.url.startsWith(BASE) ? own(req, res) : site(req, res)))
  if (to) server.on('upgrade', (req, socket, head) => {              // live reload
    const up = net.connect({ host: to.hostname, port: +to.port || 80 }, () => {
      const h = ask(req, to)
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(h).map(([k, v]) => [].concat(v).map((x) => `${k}: ${x}\r\n`).join('')).join('') + '\r\n')
      if (head.length) up.write(head)
      up.pipe(socket); socket.pipe(up)
    })
    const end = () => { up.destroy(); socket.destroy() }
    up.on('error', end).on('close', end); socket.on('error', end).on('close', end)
  })
  return new Promise((ok, no) => {
    const try_ = (p, left) => {
      server.once('error', (e) => (e.code === 'EADDRINUSE' && left ? try_(p + 1, left - 1) : no(e)))
      server.listen(p, '127.0.0.1', () => ok({ server, url: `http://localhost:${server.address().port}` }))
    }
    server.removeAllListeners('error'); try_(port, 20)
  })
}
