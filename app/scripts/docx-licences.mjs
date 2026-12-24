import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const app = resolve(import.meta.dirname, '..')
const list = join(app, 'licences/docx.json')
const version = JSON.parse(readFileSync(join(app, 'node_modules/docx/package.json'), 'utf8')).version

const USAGE = `Usage: node app/scripts/docx-licences.mjs <docx checkout>

docx arrives as one built file that holds other packages. This builds the same file from docx's own source,
checks that it equals the installed one, and writes the licence text of every package in it to app/licences/docx.json.
Prepare the checkout outside this repository:
  git clone --depth 1 --branch ${version} https://github.com/dolanmiu/docx.git <docx checkout>
  cd <docx checkout> && npm ci --ignore-scripts`

const BUILT_INTO = {
  'jszip/dist/jszip.min.js': ['immediate', 'lie', 'pako', 'setimmediate'],
}
const CHOSEN = {
  jszip: { identifier: 'MIT, chosen from MIT OR GPL-3.0-or-later', cut: text => text.split(/\n+GPL version 3\n=+/)[0] },
}

const [target] = process.argv.slice(2)
if (!target || target === '--help') {
  console.log(USAGE)
  process.exit(target ? 0 : 2)
}

const repo = resolve(target)
process.chdir(repo)
const require = createRequire(join(repo, 'package.json'))
const load = name => import(pathToFileURL(require.resolve(name)).href)
const { build } = await load('vite')
const { nodePolyfills } = await load('vite-plugin-node-polyfills')
const { default: tsconfigPaths } = await load('vite-tsconfig-paths')

const { output } = await build({
  configFile: false,
  root: repo,
  logLevel: 'warn',
  plugins: [tsconfigPaths(), nodePolyfills({ exclude: [], globals: { Buffer: false }, protocolImports: true })],
  resolve: { alias: { '@util/': `${repo}/src/util/`, '@export/': `${repo}/src/export/`, '@file/': `${repo}/src/file/`, '@shared': `${repo}/src/shared` } },
  build: {
    write: false,
    minify: false,
    target: 'es2015',
    lib: { entry: [join(repo, 'src/index.ts')], name: 'docx', fileName: () => 'index.mjs', formats: ['es'] },
    commonjsOptions: { include: [/node_modules/] },
  },
}).then(result => [result].flat()[0])
const [chunk] = output
if (chunk.code !== readFileSync(join(app, 'node_modules/docx/dist/index.mjs'), 'utf8')) {
  writeFileSync(join(tmpdir(), 'docx-rebuilt.mjs'), chunk.code)
  throw new Error(`The file built from ${repo} is not the installed docx ${version}. It is in ${join(tmpdir(), 'docx-rebuilt.mjs')}`)
}

const manifest = folder => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
function packageOf(file) {
  let folder = dirname(file)
  while (!existsSync(join(folder, 'package.json')) || !manifest(folder).name || !manifest(folder).version) folder = dirname(folder)
  return folder
}

function textOf(folder) {
  const file = readdirSync(folder).find(name => /^(licen[cs]e|copying)/i.test(name))
  if (file) return readFileSync(join(folder, file), 'utf8')
  const readme = readdirSync(folder).find(name => /^readme/i.test(name))
  const section = readme && readFileSync(join(folder, readme), 'utf8').match(/^#+ *licen[cs]e *\n([\s\S]*?)(?=\n#|\n\[|$(?![\s\S]))/im)?.[1]
  return section?.replaceAll('&lt;', '<').replaceAll('&gt;', '>')
}

const files = Object.entries(chunk.modules)
  .filter(([, module]) => module.renderedLength > 0)
  .map(([id]) => id.replace(/^\0+/, '').replace(/^commonjs-[a-z]+:/, '').replace(/\?.*$/, ''))
  .filter(id => id.includes('/node_modules/'))
const folders = new Set(files.map(packageOf))
for (const [file, names] of Object.entries(BUILT_INTO)) {
  if (files.some(id => id.endsWith(`/node_modules/${file}`))) for (const name of names) folders.add(join(repo, 'node_modules', name))
}

const packages = [...folders].map(folder => {
  const { name, version: own, license } = manifest(folder)
  const text = textOf(folder)
  if (!text) throw new Error(`${name} ${own} is inside docx and has no licence text in ${folder}`)
  return { name, version: own, identifier: CHOSEN[name]?.identifier ?? license, text: (CHOSEN[name]?.cut(text) ?? text).replaceAll('\r\n', '\n').trim() }
}).sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'))

writeFileSync(list, JSON.stringify({ name: 'docx', version, packages }, null, 2) + '\n')
console.log(`docx ${version}: ${packages.length} packages inside`)
for (const entry of packages) console.log(`  ${entry.name} ${entry.version}: ${entry.identifier}`)
