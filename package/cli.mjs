#!/usr/bin/env node
// npx good-rag          an npm project: installs it (or updates it) and adds one line. A folder of HTML: shows it with Good Rag on.
// npx good-rag 3000     any site that is already running on this computer, whatever it is built with. Changes no files.
// npx good-rag bake dist   after a build: writes the line breaks and spacing into the HTML, so pages ship no script.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, relative, resolve } from 'node:path'

const LINE = "import 'good-rag/dev'"
const root = process.cwd()
const at = (...p) => join(root, ...p)
const first = (names) => names.map((n) => at(n)).find((f) => existsSync(f))
const js = (base) => ['ts', 'tsx', 'js', 'jsx', 'mjs'].map((e) => `${base}.${e}`)
const stop = (msg) => { console.error(`\n  ${msg}\n`); process.exit(1) }

async function show(what) {
  const { serve } = await import('./serve.mjs')
  const { url } = await serve(what)
  console.log(`\n  Good Rag is on. Open ${url}\n\n  ${what.to ? `That is your site from ${what.to.origin}` : 'That is this folder'}, with the bad rags marked in red.\n  Your files are not changed. Press Ctrl+C to stop.\n`)
  await new Promise(() => {})
}
const arg = process.argv[2]
if (arg === 'bake') {
  const a = process.argv.slice(3), o = { log: (m) => console.log('  ' + m) }
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--widths') o.widths = String(a[++i]).split(',').map(Number).filter((n) => n > 0)
    else if (a[i] === '--stretch') o.stretch = Number(a[++i])
    else if (a[i] === '--base') o.base = a[++i]
    else if (a[i] === '--any-font') o.anyFont = true
    else if (!a[i].startsWith('-') && !o.dir) o.dir = resolve(a[i])
    else stop(`Not an option: ${a[i]}\n\n  npx good-rag bake <built folder> [--widths 360,390,768] [--stretch 0.05] [--base /docs/] [--any-font]`)
  }
  if (!o.dir || !existsSync(o.dir)) stop('Give it the folder your build writes, like: npx good-rag bake dist')
  const { bake } = await import('./bake.mjs')
  try { const r = await bake(o); console.log(`\n  ${r.baked} of ${r.paragraphs} paragraphs baked.\n`) } catch (e) { stop(e.message) }
  process.exit(0)
}
if (arg) {
  let to
  try { to = new URL(/^\d+$/.test(arg) ? `http://localhost:${arg}` : /^https?:/.test(arg) ? arg : `http://${arg}`) } catch { /* said below */ }
  if (!to || to.protocol !== 'http:' || !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|.+\.(localhost|test|local))$/.test(to.hostname)) stop('Give it the address of a site running on this computer, like: npx good-rag 3000')
  await show({ to })
}
const pages = () => readdirSync(root).some((f) => /\.html?$/i.test(f))
const HOW = 'Start your site the way you always do, then run this with its port number, like:\n\n    npx good-rag 3000'
if (!existsSync(at('package.json'))) {
  if (pages()) await show({ root })
  stop(HOW)
}
let pkg
try { pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) } catch { stop('package.json could not be read. Nothing was changed.') }
const deps = { ...pkg.devDependencies, ...pkg.dependencies }

// where the line goes: { file, create } or nothing when we are not sure
function target() {
  if (deps.next) {
    const have = first([...js('instrumentation-client'), ...js('src/instrumentation-client')])
    if (have) return { file: have }
    const v = /(\d+)(?:\.(\d+))?/.exec(deps.next)                       // instrumentation-client needs Next 15.3
    if (v && (+v[1] < 15 || (+v[1] === 15 && v[2] !== undefined && +v[2] < 3))) return null
    const src = existsSync(at('src/app')) || existsSync(at('src/pages')) ? 'src/' : ''
    return { file: at(`${src}instrumentation-client.${existsSync(at('tsconfig.json')) ? 'ts' : 'js'}`), create: true }
  }
  if (deps['@sveltejs/kit']) return { file: first(js('src/hooks.client')) || at(`src/hooks.client.${existsSync(at('tsconfig.json')) ? 'ts' : 'js'}`), create: !first(js('src/hooks.client')) }
  if (deps.astro || deps.nuxt) return null
  const entry = first(js('app/entry.client'))
  if (entry) return { file: entry }
  if (existsSync(at('index.html'))) {
    for (const tag of readFileSync(at('index.html'), 'utf8').match(/<script\b[^>]*>/gi) || []) {
      const src = /type=["']module["']/i.test(tag) && /\bsrc=["']([^"':]+)["']/i.exec(tag)
      const file = src && resolve(root, src[1].replace(/^\//, ''))
      if (file && existsSync(file)) return { file }
    }
  }
  const main = first([...js('src/main'), ...js('src/index')])
  return main ? { file: main } : null
}

function manager() {
  for (let d = root; ; d = dirname(d)) {
    if (existsSync(join(d, 'pnpm-lock.yaml'))) return ['pnpm', 'add']
    if (existsSync(join(d, 'yarn.lock'))) return ['yarn', 'add']
    if (existsSync(join(d, 'bun.lock')) || existsSync(join(d, 'bun.lockb'))) return ['bun', 'add']
    if (existsSync(join(d, 'package-lock.json')) || dirname(d) === d) return ['npm', 'install']
  }
}

const t = target()
if (!t) {
  if (!pkg.scripts?.dev && !pkg.scripts?.start && pages()) await show({ root })
  stop(HOW)
}
const [pm, add] = manager()
if (!deps['good-rag']) {
  console.log(`\n  Installing Good Rag with ${pm}...\n`)
  const r = spawnSync(pm, [add, 'good-rag'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status !== 0) stop(`${pm} could not install it, so nothing else was changed.`)
}

else {
  // already there: running this again brings it up to date
  const read = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')).version } catch { return null } }
  let have = null
  for (let d = root; !have; d = dirname(d)) { have = read(join(d, 'node_modules/good-rag/package.json')); if (dirname(d) === d) break }
  const mine = read(new URL('./package.json', import.meta.url)), n = (v) => v.split('.').map(Number)
  const i = have && mine ? n(mine).findIndex((x, k) => x !== n(have)[k]) : -1
  if (i >= 0 && n(mine)[i] > n(have)[i]) {
    console.log(`\n  Updating Good Rag from ${have} to ${mine} with ${pm}...\n`)
    const dev = pkg.devDependencies?.['good-rag'] ? [pm === 'bun' ? '-d' : '-D'] : []
    const r = spawnSync(pm, [add, ...dev, `good-rag@${mine}`], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
    if (r.status !== 0) stop(`${pm} could not update it, so nothing was changed.`)
    console.log('\n  Updated. If your site is running, restart it.')
  }
}

const name = relative(root, t.file)
const text = t.create ? '' : readFileSync(t.file, 'utf8')
if (/['"]good-rag\/dev['"]/.test(text)) console.log(`\n  Good Rag is already on, in ${name}.`)
else {
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  const head = /^﻿?(?:#![^\n]*\n)?(?:\s*(['"])use [a-z]+\1;?[ \t]*\r?\n)*/.exec(text)[0]   // 'use client' has to stay first
  writeFileSync(t.file, head + LINE + nl + text.slice(head.length))
  console.log(`\n  Good Rag is on. ${t.create ? 'Made' : 'Added one line to'} ${name}.`)
}
console.log('  Start your site as usual. Bad rags are marked in red, only on your computer.\n')
