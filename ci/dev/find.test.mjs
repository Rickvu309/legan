import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { run } from './find.mjs'
import { find, kindOf, storyId } from './find/answer.mjs'
import { repo } from './find/repo.mjs'

const root = mkdtempSync(join(tmpdir(), 'legan-find-test-'))
after(() => rmSync(root, { recursive: true, force: true }))

const FILES = {
  'ci/dev.mjs': '',
  'app/src/design-system/pack.yml': 'metadata:\n  purpose: The parts every page uses.\nlayer: design\n',
  'app/src/design-system/tokens/tokens.css': ':root {\n  --text-sm: 13px;\n  --text-md: 14px;\n  --row: var(--text-sm);\n}\n',
  'app/src/design-system/Widget/Widget.jsx': "import './Widget.css'\n\nexport function Widget({ label }) {\n  return <div className=\"widget\">{label ?? 'Hello there'}</div>\n}\n",
  'app/src/design-system/Widget/Widget.css': '.widget { font-size: var(--text-sm); }\n.widget:hover { color: red; }\n',
  'app/src/design-system/Widget/Widget.stories.jsx': "import { Widget } from './Widget.jsx'\n\nexport default {\n  title: 'Atoms/Widget',\n  component: Widget,\n}\n\nexport const Playground = {}\nexport const WithLongName2 = {}\n",
  'app/src/design-system/Widget/widget.test.mjs': "import { Widget } from './Widget.jsx'\nWidget()\n",
  'app/src/pages/home/pack.yml': 'metadata:\n  purpose: The home page.\nlayer: feature\ndependencies:\n  - app/src/design-system\n',
  'app/src/pages/home/index.tsx': "import { Home } from './Home.jsx'\n\nexport const routes = [\n  { path: '/home', area: 'home', layout: 'home', Component: Home },\n  { path: '/home/:id', area: 'home', layout: 'home', Component: Home },\n]\n",
  'app/src/pages/home/Home.jsx': "import { Widget } from '../../design-system/Widget/Widget.jsx'\n\nexport function Home() {\n  return <section className=\"home-page\"><Widget label=\"Nothing to do yet\" /></section>\n}\n",
  'app/src/pages/home/home.css': '.home-page { padding: 13px; }\n',
  'app/scripts/linear-roles.json': JSON.stringify({ checks: { height: 'rendered height' }, roles: [{ selector: '.widget', check: 'height', scope: 'part', part: 'Widget', use: 'the widget body', witness: 'atoms-widget--playground', role: 'row.height' }] }),
  'app/scripts/linear-spec.json': JSON.stringify({ measured: { row: { height: 13 } } }),
  'ci/verify/journeys/home.steps': 'go /home\nsee Nothing to do yet\n',
  'server/src/modules/things/pack.yml': 'layer: server-things\n',
  'server/src/modules/things/store.ts': "export const THINGS_COLLECTION = 'things'\n",
  'server/src/modules/things/index.ts': "import { THINGS_COLLECTION } from './store.ts'\nexport const list = () => THINGS_COLLECTION\n",
}
for (const [path, text] of Object.entries(FILES)) {
  mkdirSync(join(root, dirname(path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
execFileSync('git', ['init', '-q'], { cwd: root })

const ask = async (query, options = {}) => find(query, { repo: repo(root), show: 8, ...options })

test('kindOf reads what the agent typed', () => {
  assert.equal(kindOf('/issue/MKT-1'), 'route')
  assert.equal(kindOf('--text-sm'), 'token')
  assert.equal(kindOf('var(--text-sm)'), 'token')
  assert.equal(kindOf('.il-chip'), 'class')
  assert.equal(kindOf('13px'), 'value')
  assert.equal(kindOf('#5E6AD2'), 'value')
  assert.equal(kindOf('pages--inbox'), 'story')
  assert.equal(kindOf('documents/versions.ts'), 'path')
  assert.equal(kindOf('IssueRow'), 'name')
  assert.equal(kindOf('issues'), 'lower')
  assert.equal(kindOf('No results'), 'words')
})

test('storyId matches the ids Storybook gives exports', () => {
  assert.equal(storyId('Pages/Workflows', 'PlanIssue'), 'pages-workflows--plan-issue')
  assert.equal(storyId('Atoms/Widget', 'WithLongName2'), 'atoms-widget--with-long-name-2')
  assert.equal(storyId('Organisms/Layout/Issue row', 'Playground'), 'organisms-layout-issue-row--playground')
})

test('a component name prints its card: owner, code, stories, style, tests, usages', async () => {
  const { found, text } = await ask('Widget')
  assert.ok(found)
  assert.match(text, /^Widget {2}component at app\/src\/design-system\/Widget\/Widget\.jsx:3/)
  assert.match(text, /owner {4}app\/src\/design-system \(layer design, The parts every page uses\.\)/)
  assert.match(text, / {4}3 {2}export function Widget/)
  assert.match(text, /stories {2}app\/src\/design-system\/Widget\/Widget\.stories\.jsx \(Atoms\/Widget, 2 stories\): atoms-widget--playground, atoms-widget--with-long-name-2/)
  assert.match(text, /style {4}app\/src\/design-system\/Widget\/Widget\.css/)
  assert.match(text, /tests {4}app\/src\/design-system\/Widget\/widget\.test\.mjs/)
  assert.match(text, /used {5}1 time in 1 file: app\/src\/pages\/home\/Home\.jsx \(1\)/)
})

test('--show widens the code around the definition', async () => {
  const narrow = await ask('Widget', { show: 1 })
  const wide = await ask('Widget', { show: 3 })
  assert.doesNotMatch(narrow.text, / {4}4 {2}/)
  assert.match(wide.text, / {4}5 {2}\}/)
})

test('words on screen name the line that draws them and the component around it', async () => {
  const { text } = await ask('Nothing to do yet')
  assert.match(text, /^"Nothing to do yet" {2}2 lines in 2 files; drawn at app\/src\/pages\/home\/Home\.jsx:4 inside Home \(app\/src\/pages\/home\/Home\.jsx:3\)/)
  assert.match(text, /owner {4}app\/src\/pages\/home \(layer feature/)
  assert.match(text, /journeys ci\/verify\/journeys\/home\.steps:2 see Nothing to do yet/)
})

test('a route names its line, area and the screen it draws, with the journeys that open it', async () => {
  const { text } = await ask('/home/42')
  assert.match(text, /^\/home\/42 {2}route \/home\/:id at app\/src\/pages\/home\/index\.tsx:5, area home, layout home, draws Home/)
  assert.match(text, /Home {2}component at app\/src\/pages\/home\/Home\.jsx:3/)
  const exact = await ask('/home')
  assert.match(exact.text, /journeys ci\/verify\/journeys\/home\.steps:1/)
})

test('a token prints its value, what it resolves to and where it is used', async () => {
  const { text } = await ask('--text-sm')
  assert.match(text, /^--text-sm {2}design token at app\/src\/design-system\/tokens\/tokens\.css:2/)
  assert.match(text, /value {4}13px/)
  assert.match(text, /same as {2}--row/)
  assert.match(text, /used {5}2 times in 2 files/)
})

test('a class prints its rules, its markup and the parity roles that measure it', async () => {
  const { text } = await ask('.widget')
  assert.match(text, /^\.widget {2}CSS class, 2 rules in 1 file; first at app\/src\/design-system\/Widget\/Widget\.css:1/)
  assert.match(text, /markup {3}1 line in 1 file: app\/src\/design-system\/Widget\/Widget\.jsx/)
  assert.match(text, /parity {3}\.widget height: Linear 13px \(Widget, the widget body\)/)
})

test('a raw value names the tokens that hold it and the CSS that writes it by hand', async () => {
  const { text } = await ask('13px')
  assert.match(text, /tokens {3}--text-sm \(set to it\), --row \(resolves to it\)/)
  assert.match(text, /raw CSS {2}1 line in 1 file write it by hand: app\/src\/pages\/home\/home\.css/)
  assert.match(text, /parity {3}\.widget height/)
})

test('a story id prints the story, its siblings and the component it renders', async () => {
  const { text } = await ask('atoms-widget--playground')
  assert.match(text, /^atoms-widget--playground {2}story Playground of Atoms\/Widget at app\/src\/design-system\/Widget\/Widget\.stories\.jsx:8/)
  assert.match(text, /siblings atoms-widget--with-long-name-2/)
  assert.match(text, /renders {2}Widget/)
  const miss = await ask('atoms--playground')
  assert.match(miss.text, /no story has this id; nearest\n {2}node ci\/dev\.mjs find atoms-widget--playground/)
})

test('a file prints its owner, exports and importers, and a folder its contents', async () => {
  const file = await ask('Widget/Widget.jsx')
  assert.match(file.text, /exports {2}Widget:3/)
  assert.match(file.text, /imported by 3 files/)
  const folder = await ask('server/src/modules/things')
  assert.match(folder.text, /^server\/src\/modules\/things\/ {2}folder, 3 files/)
})

test('a lowercase word tries a server collection first', async () => {
  const { text } = await ask('things')
  assert.match(text, /^things {2}server collection at server\/src\/modules\/things\/store\.ts:1/)
  assert.match(text, /used {5}THINGS_COLLECTION in 1 file: server\/src\/modules\/things\/index\.ts/)
})

test('--in keeps the search inside one folder', async () => {
  const inside = await ask('Nothing to do yet', { within: ['ci'] })
  assert.match(inside.text, /drawn at ci\/verify\/journeys\/home\.steps:2/)
  const outside = await ask('Widget', { within: ['server'] })
  assert.equal(outside.found, false)
})

test('a miss prints the nearest names and how to narrow', async () => {
  const { found, text } = await ask('Widgt')
  assert.equal(found, false)
  assert.match(text, /nothing matches "Widgt"/)
  assert.match(text, /nearest {2}node ci\/dev\.mjs find Widget/)
})

test('the command treats an unknown flag as the query and exits 1 on a miss', async () => {
  const out = []
  const io = { out: line => out.push(line), err: line => out.push(line), cwd: join(root, 'app/src') }
  assert.equal(await run(['--text-sm', '--show', '2'], io), 0)
  assert.match(out.join('\n'), /^--text-sm {2}design token/)
  out.length = 0
  assert.equal(await run(['zzzzqqqq'], io), 1)
  assert.equal(await run(['Widget', '--show', 'x'], io), 2)
  assert.equal(await run([], io), 2)
  out.length = 0
  assert.equal(await run(['Home', '--in', '.'], { ...io, cwd: join(root, 'app/src/pages') }), 0)
  assert.match(out.join('\n'), /^Home {2}component/)
})
