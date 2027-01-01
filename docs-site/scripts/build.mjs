import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import mdx from '@mdx-js/rollup'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkMdxFrontmatter from 'remark-mdx-frontmatter'
import { vesselBody, vesselRing } from '../../app/src/design-system/foundations/brand.ts'
import { buildTree, neighbours, readContent } from '../src/tree/tree.mjs'
import { OPEN, withoutHeld } from '../src/held.mjs'
import { remarkOutline } from '../src/mdx/remark-outline.mjs'
import { rehypeCode } from '../src/mdx/rehype-code.mjs'
import { remarkKit } from '../src/mdx/remark-kit.mjs'
import { checkLinks } from './links.mjs'
import { groupOf, writeLlms } from './llms.mjs'
import { writeOgImages } from './og.mjs'
import { checkPageFiles, writeSeo } from './seo.mjs'
import { waitingShots } from './waiting-shots.mjs'
import { indexSearch } from './search.mjs'
import { headersFile } from './routing.mjs'
import { HEADER_RULES } from '../worker/headers.js'

export const ORIGIN = 'https://docs.legan.app'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const appDir = join(root, '../app')
const contentDir = join(root, 'content')
const publicDir = join(root, 'public')
const kitPublicDir = join(root, 'test/fixtures/public')
const dist = join(root, 'dist')
const ssrDir = join(root, 'node_modules/.cache/legan-docs-ssr')

const hashOf = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 10)

export const KIT_URL = '/__kit'

export function writeVersion(dist, repo = root) {
  const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' })
  const head = git('rev-parse', 'HEAD')
  const commit = head.status === 0 ? head.stdout.trim() : null
  const dirty = git('status', '--porcelain', '--untracked-files=no').stdout?.trim() !== ''
  writeFileSync(join(dist, 'version.json'), JSON.stringify({ commit, dirty }) + '\n')
}

export async function buildSite({ quiet = false, kit = false, open = OPEN } = {}) {
  const started = performance.now()
  const log = (...args) => { if (!quiet) console.log(...args) }
  const warnings = []
  const warn = message => warnings.push(message)

  if (!existsSync(join(appDir, 'node_modules/vite'))) throw new Error('The app is not installed. Run bun install --frozen-lockfile --cwd app from the repository root, then build again.')
  const requireApp = createRequire(join(appDir, 'package.json'))
  const { build } = requireApp('vite')
  const react = requireApp('@vitejs/plugin-react').default
  const alias = { react: join(appDir, 'node_modules/react'), 'react-dom': join(appDir, 'node_modules/react-dom') }

  const tree = buildTree(withoutHeld(readContent(contentDir), open))
  tree.warnings.forEach(warn)
  if (tree.errors.length) throw new Error('The content has errors:\n  ' + tree.errors.join('\n  '))

  rmSync(dist, { recursive: true, force: true })
  mkdirSync(join(dist, 'assets'), { recursive: true })
  writeVersion(dist)

  const client = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'warn',
    resolve: { alias },
    build: {
      outDir: dist,
      emptyOutDir: false,
      assetsInlineLimit: 0,
      rolldownOptions: {
        input: join(root, 'src/client/index.ts'),
        output: {
          entryFileNames: 'assets/docs.[hash].js',
          chunkFileNames: 'assets/[name].[hash].js',
          assetFileNames: asset => asset.names?.[0]?.endsWith('.css') ? 'assets/docs.[hash][extname]' : 'assets/[name].[hash][extname]',
        },
      },
    },
  })
  const output = client.output
  const entry = output.find(file => file.type === 'chunk' && file.isEntry)
  const css = output.filter(file => file.fileName.endsWith('.css')).map(file => '/' + file.fileName)
  const font = output.find(file => /^assets\/InterVariable-primary\.[\w-]+\.woff2$/.test(file.fileName))
  if (!entry || !css.length || !font) throw new Error('The client build wrote no script, stylesheet or Inter font')

  const themeSource = readFileSync(join(root, 'src/client/theme.js'))
  const themeName = `assets/theme.${hashOf(themeSource)}.js`
  writeFileSync(join(dist, themeName), themeSource)

  const assets = { css, themeScript: '/' + themeName, clientScript: '/' + entry.fileName, font: '/' + font.fileName }

  await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'warn',
    plugins: [
      { enforce: 'pre', ...mdx({ remarkPlugins: [remarkFrontmatter, remarkMdxFrontmatter, remarkGfm, [remarkKit, { open }], remarkOutline], rehypePlugins: [[rehypeCode, { warn }]] }) },
      react({ include: /\.(mdx|tsx?)$/ }),
    ],
    resolve: { alias },
    ssr: { noExternal: true },
    build: {
      ssr: join(root, 'src/render.tsx'),
      outDir: ssrDir,
      emptyOutDir: true,
      rolldownOptions: { output: { format: 'esm', entryFileNames: 'render.mjs' } },
    },
  })
  const { renderPage, renderNotFound } = await import(pathToFileURL(join(ssrDir, 'render.mjs')).href + '?t=' + Date.now())

  const publicDirs = kit ? [publicDir, kitPublicDir] : [publicDir]
  const hasPublicFile = path => Boolean(publicDirs.map(dir => join(dir, path)).find(existsSync))
  const readPublicFile = path => {
    const full = publicDirs.map(dir => join(dir, path)).find(existsSync)
    return full ? readFileSync(full) : null
  }
  for (const page of tree.pages) {
    const { prev, next } = neighbours(tree, page)
    const html = renderPage({
      tabs: tree.tabs, page, prev, next, assets, origin: ORIGIN, hasPublicFile, readPublicFile,
      warn: message => warn(`content/${page.file}: ${message}`),
    })
    const dir = join(dist, page.url)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.html'), html)
  }
  if (kit) {
    const page = { type: 'page', tab: tree.tabs[0].id, file: 'kitchen-sink.mdx', url: KIT_URL, title: 'Content kit', description: 'Every MDX component the docs pages may use, rendered for review.' }
    const html = renderPage({
      tabs: tree.tabs, page, prev: null, next: null, assets, origin: ORIGIN, hasPublicFile, readPublicFile, module: '/test/fixtures/kitchen-sink.mdx',
      warn: message => warn(`test/fixtures/kitchen-sink.mdx: ${message}`),
    })
    mkdirSync(join(dist, KIT_URL), { recursive: true })
    writeFileSync(join(dist, KIT_URL, 'index.html'), html)
  }
  writeFileSync(join(dist, '404.html'), renderNotFound({ tabs: tree.tabs, assets, origin: ORIGIN }))

  const waiting = waitingShots(contentDir, tree.pages.map(page => page.file), open)
  for (const dir of publicDirs) if (existsSync(dir)) cpSync(dir, dist, { recursive: true, filter: from => !waiting.has(basename(from)) })
  if (!existsSync(join(dist, 'favicon.svg'))) {
    writeFileSync(join(dist, 'favicon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="#0E4A2E" fill-rule="evenodd" d="${vesselRing}"/><path fill="#0E4A2E" d="${vesselBody}"/></svg>`)
  }

  await writeLlms({ dist, tree, contentDir, origin: ORIGIN, open })
  writeSeo({ root, dist, tree, origin: ORIGIN })
  const og = await writeOgImages({ dist, pages: tree.pages.map(page => ({ ...page, group: groupOf(tree, page) })) })
  log(`Share images: ${og.rendered} rendered, ${og.reused} unchanged`)
  const missing = checkPageFiles(dist, tree.pages)
  if (missing.length) throw new Error('Pages without their AI or share files:\n  ' + missing.join('\n  '))

  const broken = checkLinks(dist, tree.pages)
  for (const message of warnings) console.warn('warning: ' + message)
  if (broken.length) throw new Error('Broken internal links:\n  ' + broken.join('\n  '))
  await indexSearch(dist)
  writeFileSync(join(dist, '_headers'), headersFile(HEADER_RULES))

  log(`Built ${tree.pages.length} pages to ${dist} in ${Math.round(performance.now() - started)} ms`)
  return { tree, assets, warnings }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await buildSite()
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
