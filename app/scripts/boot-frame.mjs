import { join } from 'node:path'
import { rolldown } from 'rolldown'
import { readPageRoutes, ROUTES_MODULE } from './page-routes.mjs'

export const BOOT_SCRIPT = '<script src="./src/boot.ts"></script>'
export const BOOT_FILE = 'boot.js'

export async function bundleBoot(appDir) {
  const routes = readPageRoutes(appDir).map(({ path, layout }) => ({ path, layout }))
  const table = '\0' + ROUTES_MODULE
  const bundle = await rolldown({
    input: join(appDir, 'src/boot.ts'),
    plugins: [{
      name: 'legan-boot-routes',
      resolveId: source => source === ROUTES_MODULE ? table : null,
      load: id => id === table ? `export default ${JSON.stringify(routes)}` : null,
    }],
  })
  try {
    const { output } = await bundle.generate({ format: 'iife', minify: true })
    return output[0].code
  } finally {
    await bundle.close()
  }
}

export function bootFrame(appDir, { product }) {
  let base = '/'
  return [
    { name: 'legan-boot-frame-source', transformIndexHtml: { order: 'pre', handler: html => html.replace(BOOT_SCRIPT, '') } },
    {
      name: 'legan-boot-frame',
      configResolved(config) { base = config.base },
      transformIndexHtml: {
        order: 'post',
        handler: (html, context) => product && context.filename.endsWith('index.html')
          ? { html, tags: [{ tag: 'script', attrs: { src: base + BOOT_FILE }, injectTo: 'head' }] }
          : html,
      },
      async generateBundle() {
        if (product) this.emitFile({ type: 'asset', fileName: BOOT_FILE, source: await bundleBoot(appDir) })
      },
    },
  ]
}
