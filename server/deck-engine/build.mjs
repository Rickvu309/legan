import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SIGNED_NUMBER } from './entries/signed-number.ts'

const here = import.meta.dirname
const { repository, commit } = JSON.parse(readFileSync(join(here, 'source.json'), 'utf8'))
const wanted = process.env.LEGAN_AIRDESIGN ?? join(homedir(), '.cache/legan-deck-engine', commit)
mkdirSync(wanted, { recursive: true })
const checkout = realpathSync(wanted)
const stage = join(checkout, '.legan')
const PACKS = ['aws', 'azure', 'gcp', 'k8s', 'tech']
const THREADS = 2
const NOT_READ = ['cards', 'verdicts', 'maps', 'fonts', 'variables']
const LICENCES = ['LICENSE', 'NOTICE', 'packages/fonts/licenses', 'packages/taste/src/families/figures/LICENSE', 'packages/taste/src/families/sound/LICENSE', 'apps/web/src/icons/LICENSE']

const run = (command, args, cwd = checkout) => execFileSync(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] })

if (!existsSync(join(checkout, '.git'))) {
  run('git', ['init', '-q'])
  run('git', ['fetch', '-q', '--depth', '1', repository, commit])
  run('git', ['checkout', '-q', 'FETCH_HEAD'])
}
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' }).trim()
if (head !== commit) throw new Error(`${checkout} is at ${head}, not ${commit}. Delete it, or set LEGAN_AIRDESIGN to a clean checkout.`)
run('git', ['checkout', '-q', '--', '.'])
run('git', ['clean', '-fdq', 'apps', 'packages'])
for (const file of readdirSync(join(here, 'patches')).toSorted()) run('git', ['apply', '--whitespace=nowarn', join(here, 'patches', file)])
if (!existsSync(join(checkout, 'node_modules'))) run('pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'])
if (!existsSync(join(checkout, 'apps/api/dist'))) run('pnpm', ['exec', 'tsc', '-b', 'packages/mcp', 'packages/render', 'packages/pdf', 'apps/api'])

const store = join(checkout, 'node_modules/.pnpm')
const installed = (folder, name = folder) => join(store, readdirSync(store).find(entry => entry.startsWith(`${folder}@`)), 'node_modules', name)
const { build } = createRequire(import.meta.url)(installed('esbuild'))

const entries = join(checkout, 'apps/api/legan')
cpSync(join(here, 'entries'), entries, { recursive: true })

const patched = (path, from, to) => {
  const text = readFileSync(path, 'utf8')
  if (text.search(from) < 0) throw new Error(`${path} no longer holds ${from}`)
  return { contents: text.replace(from, to), loader: 'ts' }
}

const adapted = {
  name: 'legan-deck-engine',
  setup(bundler) {
    const pack = new RegExp(`[/\\\\](catalog|render)[/\\\\](src|dist)[/\\\\]icon-packs[/\\\\](${PACKS.join('|')})\\.(ts|js)$`)
    bundler.onLoad({ filter: pack }, ({ path }) => {
      const [, owner, , name] = pack.exec(path)
      return { contents: owner === 'catalog' ? `export const ${name} = []` : 'export const icons = {}', loader: 'js' }
    })
    bundler.onLoad({ filter: /[/\\]doom[/\\](dist|src)[/\\]layout[/\\]preset-(arrows|basic|callouts|connectors|rounded|special)\.(js|ts)$/ }, ({ path }) => {
      const name = basename(path).replace(/^preset-(.)(.*)\..*$/, (_, first, rest) => `preset${first.toUpperCase()}${rest}`)
      return { contents: name === 'presetBasic' ? `export { shapes as presetBasic } from ${JSON.stringify(join(entries, 'shapes.ts'))}` : `export const ${name} = {}`, loader: 'js' }
    })
    for (const file of ['script-pool', 'studio-prints']) bundler.onLoad({ filter: new RegExp(`[/\\\\]${file}\\.js$`) }, ({ path }) => patched(path, /\bavailableParallelism\(\)/, String(THREADS)))
    bundler.onLoad({ filter: /taste[/\\]dist[/\\]src[/\\]parts[/\\](text-layer|label-text)\.js$/ }, ({ path }) => patched(path, /textFromMarkdown\(text,/, `textFromMarkdown(text.replace(${SIGNED_NUMBER}, '$1\\\\$2'),`))
    bundler.onResolve({ filter: /picture-decode\.js$/ }, () => ({ path: join(entries, 'picture-decode.ts') }))
    bundler.onLoad({ filter: /picture-child\.ts$/ }, ({ path }) => patched(path, /require\.resolve\("harfbuzzjs\/dist\/harfbuzz-subset\.wasm"\)/, 'new URL("../wasm/harfbuzz-subset.wasm", import.meta.url)'))
    bundler.onLoad({ filter: /esm[/\\]dynamicIconImports\.mjs$/ }, async ({ path }) => ({ contents: await iconTable(path), loader: 'js' }))
  },
}

const iconTable = async path => {
  const { default: loaders } = await import(pathToFileURL(path).href)
  const icons = await Promise.all(Object.entries(loaders).map(async ([name, load]) => [name, (await load())['__iconData']?.node]))
  if (icons.length < 1000 || icons.some(([, node]) => !Array.isArray(node))) throw new Error(`The icons in ${path} could not be read.`)
  return `const nodes = JSON.parse(${JSON.stringify(JSON.stringify(Object.fromEntries(icons)))})\nexport default Object.fromEntries(Object.entries(nodes).map(([name, node]) => [name, async () => ({ __iconData: { node } })]))`
}

rmSync(stage, { recursive: true, force: true })
const { metafile } = await build({
  absWorkingDir: checkout,
  bundle: true,
  format: 'esm',
  splitting: true,
  minifySyntax: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
  jsx: 'automatic',
  platform: 'node',
  target: 'node24',
  define: { 'process.env.NODE_ENV': '"production"' },
  alias: { '@': join(checkout, 'apps/web/src') },
  nodePaths: [join(checkout, 'apps/web/node_modules')],
  outdir: join(stage, 'dist/server'),
  chunkNames: '[name]-[hash]',
  plugins: [adapted],
  entryPoints: {
    index: join(entries, 'engine.tsx'),
    'script-worker': join(checkout, 'packages/agent/src/script-worker.ts'),
    'studio-print-worker': join(checkout, 'packages/agent/src/studio-print-worker.ts'),
    'picture-child': join(checkout, 'apps/api/src/picture/picture-child.ts'),
  },
  external: ['@napi-rs/canvas'],
  banner: { js: "import{createRequire as leganRequire}from'node:module';const require=leganRequire(import.meta.url);" },
})

const inputs = Object.values(metafile.outputs).flatMap(output => Object.entries(output.inputs).filter(([, input]) => input.bytesInOutput > 200).map(([path]) => path))
const refused = inputs.filter(path => /icon-packs|logo-set|agent-logos|gemini-art|antigravity-art|node_modules\/sharp/.test(path))
if (refused.length) throw new Error(`The bundle holds files that AirDesign's NOTICE keeps out of its licence:\n${refused.join('\n')}`)

for (const path of Object.keys(metafile.outputs)) {
  if (readFileSync(join(checkout, path), 'utf8').includes(homedir())) throw new Error(`${path} names a folder of this computer.`)
}

const WASM_FROM = ['packages/fonts/node_modules/harfbuzzjs/dist/harfbuzz.wasm', `${relative(checkout, installed('@jitl+quickjs-wasmfile-release-sync', '@jitl/quickjs-wasmfile-release-sync'))}/dist/emscripten-module.wasm`]
const OTHER_NOTICES = {}
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i
const packages = new Map()
for (const path of [...Object.values(metafile.outputs).flatMap(output => Object.keys(output.inputs)), ...WASM_FROM]) {
  const found = /^(.*[/\\]?node_modules[/\\]((?:@[^/\\]+[/\\])?[^/\\]+))[/\\]/.exec(path)
  if (!found || packages.has(found[2])) continue
  const folder = join(checkout, found[1])
  const { version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
  const texts = readdirSync(folder).filter(file => LICENCE_FILE.test(file)).toSorted().map(file => readFileSync(join(folder, file), 'utf8').trim())
  const known = OTHER_NOTICES[found[2]]
  if (!texts.length && known) texts.push(readFileSync(join(checkout, known), 'utf8').trim())
  if (!texts.length) throw new Error(`${found[2]} ${version} (${license}) is in the bundle but has no licence file. Find its notice and name it in OTHER_NOTICES.`)
  packages.set(found[2], `${found[2]} ${version}\n${'='.repeat(72)}\n\n${texts.join('\n\n')}\n`)
}
const notices = [...packages].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([, text]) => text).join('\n\n')

const place = (from, to) => cpSync(from, join(stage, to), { recursive: true })
const { fontRevision } = await import(pathToFileURL(join(checkout, 'packages/fonts/dist/index.js')).href)
const carlito = `fonts/${fontRevision}/ofl/carlito`
mkdirSync(join(stage, carlito), { recursive: true })
for (const file of ['METADATA.pb', 'OFL.txt', 'Carlito-Regular.ttf', 'Carlito-Bold.ttf', 'Carlito-Italic.ttf', 'Carlito-BoldItalic.ttf']) {
  const response = await fetch(`https://raw.githubusercontent.com/google/fonts/${fontRevision}/ofl/carlito/${file}`)
  if (!response.ok) throw new Error(`${file} answered ${response.status}.`)
  writeFileSync(join(stage, carlito, file), Buffer.from(await response.arrayBuffer()))
}
const harfbuzz = join(checkout, 'packages/fonts/node_modules/harfbuzzjs/dist')
place(realpathSync(join(checkout, 'apps/api/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')), 'dist/server/pdf.worker.mjs')
place(join(checkout, 'packages/fonts/wasm/icu-breaks.wasm'), 'dist/wasm/icu-breaks.wasm')
place(join(harfbuzz, 'harfbuzz-subset.wasm'), 'dist/wasm/harfbuzz-subset.wasm')
place(join(harfbuzz, 'harfbuzz.wasm'), 'dist/server/harfbuzz.wasm')
place(join(installed('@jitl+quickjs-wasmfile-release-sync', '@jitl/quickjs-wasmfile-release-sync'), 'dist/emscripten-module.wasm'), 'dist/server/emscripten-module.wasm')
for (const file of ['Geist[wght].ttf', 'Geist-Italic[wght].ttf', 'Geist-OFL.txt']) place(join(checkout, 'apps/api/fonts', file), join('fonts', file))
for (const folder of readdirSync(join(checkout, 'packages/taste/files')).filter(name => !NOT_READ.includes(name))) place(join(checkout, 'packages/taste/files', folder), join('files', folder))
const guides = join(stage, 'files')
for (const file of readdirSync(guides, { recursive: true })) {
  if (basename(file) !== 'SKILL.md') continue
  const path = join(guides, file)
  const guide = readFileSync(path, 'utf8')
  if (/\bstudio\b/i.test(guide)) writeFileSync(path, guide.replace(/^# .+$/m, '$&\n\nUse at most one 3D figure with studio light in each deck, also where this guide asks for more. A second one makes the deck too large to save. Show the others as plans.'))
}
place(join(here, 'entries/engine.d.ts'), 'dist/server/index.d.ts')
for (const path of LICENCES) place(join(checkout, path), join('licences', path))
place(join(checkout, 'LICENSE'), 'LICENSE')
place(join(checkout, 'NOTICE'), 'NOTICE')
writeFileSync(join(stage, 'THIRD-PARTY-NOTICES'), `The built files in dist/ hold code from these packages. Each keeps its own licence.\n\n${notices}`)
writeFileSync(join(stage, 'package.json'), `${JSON.stringify({ name: 'legan-deck-engine', version: `0.0.0-${commit.slice(0, 12)}`, private: true, type: 'module', license: 'MIT', repository, exports: { '.': { types: './dist/server/index.d.ts', import: './dist/server/index.js' } }, dependencies: { '@napi-rs/canvas': '1.2.1' } }, null, 2)}\n`)

const built = join(here, '../vendor/legan-deck-engine.tgz')
mkdirSync(join(here, '../vendor'), { recursive: true })
execFileSync('tar', ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '--transform=s,^\\.,package,', '--use-compress-program=gzip -n9', '-cf', built, '-C', stage, '.'])

const lock = join(here, '../bun.lock')
const hash = createHash('sha512').update(readFileSync(built)).digest('base64')
writeFileSync(lock, readFileSync(lock, 'utf8').replace(/("legan-deck-engine@.*"sha512-)[^"]+/, `$1${hash}`))
