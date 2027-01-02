import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { reasonIn } from '../camera.mjs'
import { browsersHere, routeOf } from '../pictures.mjs'
import { repo } from '../repos.mjs'
import { siteIn } from '../site.mjs'
import { contained, sandboxProblem } from '../sandbox.mjs'
import { UNIX, builder, editOnly } from './builder.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(userInfo().homedir, process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright')
const problem = process.platform === 'win32' ? 'Pictures are taken on Linux and macOS' : await sandboxProblem()
const needs = problem ? `needs a sandbox: ${problem.slice(0, 60)}` : browsersHere().length ? false : 'needs a browser'
const TAKES = { skip: needs, timeout: 240_000 }
const MINUTES = 200_000

const page = (body, head = '') => `<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="style.css">${head}</head><body>${body}</body></html>`
const writes = (files, also = '') => `for (const [name, text] of Object.entries(${JSON.stringify(files)})) { fs.mkdirSync(require('node:path').dirname(name), { recursive: true }); fs.writeFileSync(name, text) } ${also}; done('Changed the page.')`

async function built(t, files, changes, { also, add = [], ...options } = {}) {
  const b = await builder(t, { files, sandbox: { problem: sandboxProblem, contained }, ...options })
  if (add.length) assert.equal(await repo(b.home, ['add', b.folder, ...add], () => {}), 0)
  const last = await b.last(b.order(writes(changes, also)), MINUTES)
  assert.equal(last.type, 'done', JSON.stringify(last))
  return { ...b, pages: last.evidence.pages, bytesOf: shot => b.backend.files.get(shot.file).bytes }
}

const sizes = ({ wide, phone }) => [wide, phone].map(({ before, after }) => [before && [before.width, before.height], after && [after.width, after.height]])

test('a build that changes only the styles shows the page that uses them, before and after, wide and on a phone', TAKES, async t => {
  const b = await built(t, { 'site/index.html': page('<h1>Trips</h1><div class="tall"></div>'), 'site/style.css': 'body{margin:0}.tall{height:2000px}', 'other/index.html': page('Another client') }, { 'site/style.css': 'body{margin:0;background:teal}.tall{height:3000px}' })
  assert.deepEqual(b.pages.shown.map(({ path }) => path), ['site/index.html'])
  const [[wideBefore, wideAfter], [phoneBefore, phoneAfter]] = sizes(b.pages.shown[0])
  assert.deepEqual([wideBefore[0], wideAfter[0], phoneBefore[0], phoneAfter[0]], [1440, 1440, 390, 390])
  assert.equal(wideAfter[1] - wideBefore[1], 1000)
  assert.equal(phoneAfter[1] - phoneBefore[1], 1000)
  assert.equal(b.bytesOf(b.pages.shown[0].wide.after).toString('hex', 0, 3), 'ffd8ff')
  assert.equal(b.pages.shown[0].wide.after.marks.length, 1)
})

test('a new page has no picture from before, an unchanged look says so, and a very long page is cut', TAKES, async t => {
  const b = await built(t, { 'index.html': page('<h1>Same</h1>'), 'style.css': '' }, { 'index.html': page('<h1>Same</h1><!-- a note -->'), 'new.html': page('<h1>New</h1><div style="height:20000px"></div>') })
  const [old, fresh] = ['index.html', 'new.html'].map(path => b.pages.shown.find(one => one.path === path))
  assert.equal(old.same, true)
  assert.deepEqual([fresh.same, fresh.wide.before, fresh.wide.after.height, fresh.wide.after.cut], [undefined, undefined, 8000, true])
})

test('a page that never stops loading, loops forever, moves without end or comes out empty still ends the build', TAKES, async t => {
  const b = await built(t, { 'README.md': '# App\n' }, {
    'loads.html': page('<h1>Loads</h1><script>setInterval(() => fetch("style.css?" + Math.random()), 5)</script><img src="http://pictures.example/a.png">'),
    'loops.html': page('<h1>Loops</h1><script>setTimeout(() => { while (true) {} }, 0)</script>'),
    'moves.html': page('<h1>Moves</h1><style>@keyframes in{from{opacity:0}}@keyframes turn{to{transform:rotate(360deg)}}h1{animation:in 5s}i{display:block;width:9px;height:9px;background:red;animation:turn 1s infinite}</style><i></i>'),
    'needs.html': page('<div id="root"></div><script type="module" src="/src/main.tsx"></script>'),
  })
  const facts = Object.fromEntries(b.pages.shown.map(one => [one.path, [!!one.wide.after, !!one.stuck, !!one.empty, !!one.outside]]))
  assert.deepEqual(facts, { 'loads.html': [true, false, false, true], 'loops.html': [false, true, false, false], 'moves.html': [true, false, false, false], 'needs.html': [true, false, true, false] })
})

test('a page can not read this computer or reach a server on it, and shows only what the attempt saved', TAKES, async t => {
  const secret = mkdtempSync(join(homedir(), 'legan-test-home-'))
  t.after(() => rmSync(secret, { recursive: true, force: true }))
  writeFileSync(join(secret, 'private.html'), page('<div style="height:3000px">planted</div>'))
  let asked = 0
  const server = createServer((_, res) => { asked++; res.writeHead(200, { 'access-control-allow-origin': '*' }).end('planted') })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => server.close())
  const b = await built(t, { 'README.md': '# App\n' }, { '.gitignore': 'left.js\n', 'left.js': 'document.write("<p style=height:4000px>")', 'index.html': page(`<h1>Asks</h1><script src="left.js"></script><script>fetch('http://127.0.0.1:${server.address().port}/').then(() => { document.body.style.height = '5000px' })</script>`) }, { also: `fs.symlinkSync(${JSON.stringify(join(secret, 'private.html'))}, 'linked.html')` })
  const shown = Object.fromEntries(b.pages.shown.map(one => [one.path, one]))
  assert.equal(asked, 0)
  assert.ok(shown['index.html'].wide.after.height < 3000)
  assert.equal(shown['linked.html'], undefined)
})

test('a command that serves the site gets a port and shows the front page, and one that never answers is named', TAKES, async t => {
  const serve = `"${process.execPath}" -e 'require("node:http").createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(require("node:fs").readFileSync("src/title.txt")) }).listen(process.env.PORT)'`
  const b = await built(t, { 'src/title.ts': 'one', 'src/title.txt': '<h1>One</h1>' }, { 'src/title.ts': 'two', 'src/title.txt': '<h1>Two</h1><p>More</p>' }, { add: ['--serve', serve] })
  assert.deepEqual(b.pages.shown.map(({ path, same }) => [path, same]), [['', undefined]])
  const silent = await built(t, { 'src/title.ts': 'one' }, { 'src/title.ts': 'two' }, { add: ['--serve', 'exit 1'] })
  assert.deepEqual(silent.pages, { none: 'not_served', used: 'exit 1' })
  const lost = await built(t, { 'src/title.ts': 'one' }, { 'src/title.ts': 'two' }, { add: ['--serve', `"${process.execPath}" -e 'require("node:http").createServer((q, r) => r.writeHead(404).end()).listen(process.env.PORT)'`] })
  assert.deepEqual(lost.pages, { none: 'failed' })
})

test('a build without a page, a sandbox or a browser goes on and says which is missing', UNIX, async t => {
  const plain = await builder(t, { sandbox: editOnly })
  const none = async prompt => (await plain.last(plain.order(prompt), 60_000)).evidence.pages
  assert.deepEqual(await none(writes({ 'src/sum.js': 'export const sum = 2\n' })), { none: 'no_page' })
  const empty = mkdtempSync(join(tmpdir(), 'legan-no-browser-'))
  t.after(() => rmSync(empty, { recursive: true, force: true }))
  assert.deepEqual(browsersHere({ PATH: empty, PLAYWRIGHT_BROWSERS_PATH: empty }), [])
  mkdirSync(join(empty, 'snap'))
  symlinkSync('/usr/bin/env', join(empty, 'chromium'))
  assert.equal(browsersHere({ PATH: empty, PLAYWRIGHT_BROWSERS_PATH: empty }).length, process.platform === 'darwin' ? 0 : 1)
})

test('the address of a page follows from its file', () => {
  const routes = { 'public/about.html': 'about.html', 'docs/index.html': 'docs/', 'index.html': '', 'src/pages/index.astro': '', 'src/pages/trips/island.astro': 'trips/island', 'app/(shop)/pricing/page.tsx': 'pricing', 'app/pricing/Table.tsx': null, 'app/trips/[id]/page.tsx': null, 'pages/_app.tsx': null, 'pages/api/book.ts': null, 'src/Button.tsx': null }
  assert.deepEqual(Object.fromEntries(Object.keys(routes).map(path => [path, routeOf(path)])), routes)
})

test('the reason a site could not be built is the line that says it, not the stack or the end of a program’s report', () => {
  const svelte = "> vite build\n\nerror during build:\n  SvelteKit error: config_file_unsupported\n  `svelte.config.js` is no longer used. Please pass configuration in your Vite config.\n  https://svelte.dev/e/kit\n      at Handler (file:///a.js:278:9)\n      at async run (file:///b.js:1:1) {\n    plugin: 'x',\n    hook: 'config'\n  }\n"
  assert.equal(reasonIn(svelte), '`svelte.config.js` is no longer used. Please pass configuration in your Vite config.')
  assert.equal(reasonIn('sh: 1: astro: not found\nnpm error Lifecycle script `build` failed\nnpm error path /x\n'), 'sh: 1: astro: not found')
  assert.equal(reasonIn('\u001b[31mBuild failed because of webpack errors\u001b[0m\n'), 'Build failed because of webpack errors')
  assert.equal(reasonIn(''), null)
})

test('the site is found from package.json, its own build script comes first, and a repository without one is plain files', () => {
  const found = (read, locks) => siteIn(JSON.stringify(read), '.', locks)
  assert.deepEqual([found({ devDependencies: { vite: '8', '@sveltejs/kit': '3' } }).name, found({ devDependencies: { vite: '8', '@sveltejs/kit': '3' } }).build], ['SvelteKit', 'vite build'])
  assert.deepEqual([found({ scripts: { build: 'tsc && vite build' }, dependencies: { vite: '8' } }).build, found({ scripts: { build: 'x' } }, ['bun.lock']).build], ['npm run build', 'bun run build'])
  assert.deepEqual([found({ scripts: { test: 'x' }, dependencies: { express: '5' } }), siteIn('{', '.')], [null, null])
})

test('a repository with a build script is built with its own packages, before and after, and a build that fails says why', TAKES, async t => {
  const made = title => `const fs = require('node:fs'); if (!fs.existsSync('node_modules/paint')) { console.error('The package paint is missing.'); process.exit(1) } fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/index.html', '<h1>${title}</h1>')`
  const named = JSON.stringify({ scripts: { build: `"${process.execPath}" build.cjs` } })
  const files = { 'package.json': named, '.gitignore': 'node_modules\ndist\n', 'build.cjs': made('One'), 'src/look.css': 'a{}' }
  const tools = ['--tools', dirname(dirname(process.execPath))]
  const b = await built(t, files, { 'build.cjs': made('Two'), 'src/look.css': 'b{}' }, { install: 'mkdir -p node_modules/paint && touch node_modules/paint/x', add: tools })
  assert.deepEqual([b.pages.used, b.pages.shown.map(({ path, same }) => [path, same])], ['npm run build', [['', undefined]]])
  const broken = await built(t, files, { 'src/look.css': 'b{}' }, { add: tools })
  assert.deepEqual(broken.pages, { none: 'not_served', used: 'npm run build', said: 'The package paint is missing.' })
})
