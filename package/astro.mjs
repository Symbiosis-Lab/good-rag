// Good Rag for Astro: bakes the line breaks and spacing into the built pages, so they ship no Good Rag script.
//
//   // astro.config.mjs
//   import goodRag from 'good-rag/astro'
//   export default defineConfig({ integrations: [goodRag()] })
//
// Mark paragraphs with data-good-rag as usual. Takes the same options as bake() (widths, stretch, anyFont).
// Static output only: pages rendered on request are not in the build to bake.
import { fileURLToPath } from 'node:url'

export default function goodRag(options = {}) {
  let base = '/'
  return {
    name: 'good-rag',
    hooks: {
      'astro:config:done': ({ config }) => { base = config.base || '/' },
      'astro:build:done': async ({ dir, logger }) => {
        const { bake } = await import('./bake.mjs')
        const r = await bake({ ...options, dir: fileURLToPath(dir), base, log: (m) => logger.info(m.replace(/^good-rag: /, '')) })
        logger.info(`${r.baked} of ${r.paragraphs} paragraphs baked`)
      },
    },
  }
}
