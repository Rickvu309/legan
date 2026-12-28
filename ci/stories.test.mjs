import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { LIST } from './products.mjs'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  INERT, MAX_SHARDS, PRODUCT_ALIASES, RUNS_EVERY_STORY, PER_SHARD, STORY_GLOBS, buildGraph, estimate, globRegExp, plan, scan, sameIds, selectStories, shardsFor, storyIds,
} from './stories.mjs'
import { A11Y_LEFT_OUT, A11Y_WIDTH, A11Y_WIDTHS, FACTORY_PARTS, readsA11y } from '../app/scripts/a11y-width.mjs'

const repo = resolve(import.meta.dirname, '..')
let built
const realGraph = () => (built ??= buildGraph(repo))

const PREVIEW = `
import './preview.css'
import { DesignSystemProvider } from '../src/design-system/index.js'
import { PartDocs } from './PartDocs.jsx'
export default {}
`
const BASE = {
  'app/.storybook/preview.jsx': PREVIEW,
  'app/.storybook/preview.css': '@import "../src/design-system/tokens.css";',
  'app/.storybook/PartDocs.jsx': "import parts from 'virtual:legan-parts'\nexport const PartDocs = () => null",
  'app/src/design-system/index.js': "import './base.css'\nexport { DesignSystemProvider } from './Provider.jsx'\nexport { Button } from './Button.jsx'\nexport { Badge as Pill } from './Badge.jsx'\nexport * from './more.js'",
  'app/src/design-system/base.css': '.x { color: red }',
  'app/src/design-system/tokens.css': ':root { --ink: #000 }',
  'app/src/design-system/Provider.jsx': 'export function DesignSystemProvider() {}',
  'app/src/design-system/Button.jsx': "import './Button.css'\nexport function Button() {}",
  'app/src/design-system/Button.css': '.button { background: url("./mark.svg") }',
  'app/src/design-system/mark.svg': '<svg/>',
  'app/src/design-system/Badge.jsx': 'export function Badge() {}',
  'app/src/design-system/more.js': "export { Chip } from './Chip.jsx'",
  'app/src/design-system/Chip.jsx': 'export function Chip() {}',
  'app/src/design-system/Button.stories.tsx': "import { Button } from './index.js'\nexport default { title: 'Atoms/Button' }\nexport const Playground = {}\nexport const Wide = {}",
  'app/src/design-system/Badge.stories.tsx': "import { Pill } from './index.js'\nexport default { title: 'Atoms/Badge' }\nexport const Default = {}",
  'app/src/design-system/Chip.stories.tsx': "import { Chip } from './index.js'\nexport default { title: 'Atoms/Chip' }\nexport const Default = {}",
  'app/src/design-system/Button.test.mjs': '',
  'app/src/design-system/README.md': '',
  'app/src/pages/Page.jsx': "const areas = import.meta.glob('./*/area.js', { eager: true })\nconst lazy = () => import('./Lazy.jsx')\nimport { Button } from '../design-system/index.js'\nexport const Page = () => null",
  'app/src/pages/Lazy.jsx': 'export default () => null',
  'app/src/pages/one/area.js': 'export default 1',
  'app/src/pages/Page.stories.tsx': "import { Page } from './Page.jsx'\nexport default { title: 'Pages/Workspace' }\nexport const Home = {}\nexport const Inbox = {}",
  'app/src/Intro.mdx': "import { Meta } from '@storybook/addon-docs/blocks'\n\n<Meta title=\"Introduction/Overview\" />",
  'app/src/main.jsx': "import { Page } from './pages/Page.jsx'\nimport { start } from './start.js'",
  'app/src/start.js': 'export const start = 1',
  'app/index.html': '<script type="module" src="/src/main.jsx"></script>',
}

function tree(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'legan-stories-'))
  for (const [path, text] of Object.entries({ ...BASE, ...extra })) {
    if (text === null) continue
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

function withTree(extra, fn) {
  const root = tree(extra)
  try {
    return fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const pick = (paths, extra = {}) => withTree(extra, root => selectStories(paths, root))

test('a component change runs only the stories that import it, through the barrel by name', () => {
  assert.deepEqual(pick(['app/src/design-system/Badge.jsx']), {
    all: false, files: ['./src/design-system/Badge.stories.tsx'], docs: true, because: ['app/src/design-system/Badge.jsx'], total: 5,
  })
  assert.deepEqual(pick(['app/src/design-system/Chip.jsx']).files, ['./src/design-system/Chip.stories.tsx'])
  assert.deepEqual(pick(['app/src/design-system/Button.jsx']).files, ['./src/design-system/Button.stories.tsx', './src/pages/Page.stories.tsx'])
})

test('a page change follows import.meta.glob and import() into the page stories only', () => {
  for (const path of ['app/src/pages/Page.jsx', 'app/src/pages/Lazy.jsx', 'app/src/pages/one/area.js']) {
    const got = pick([path])
    assert.deepEqual([got.all, got.files, got.docs], [false, ['./src/pages/Page.stories.tsx'], false], path)
  }
  const added = pick(['app/src/pages/two/area.js'], { 'app/src/pages/two/area.js': 'export default 2' })
  assert.deepEqual(added.files, ['./src/pages/Page.stories.tsx'])
  const deleted = pick(['app/src/pages/gone/area.js'])
  assert.deepEqual(deleted.files, ['./src/pages/Page.stories.tsx'])
})

test('a TypeScript part, its .tsx story and a .ts module it imports are followed like JavaScript ones', () => {
  const typed = {
    'app/src/design-system/more.js': "export { Chip } from './Chip.jsx'\nexport { Tag } from './Tag.tsx'",
    'app/src/design-system/Tag.tsx': "import type { ReactNode } from 'react'\nimport { tone } from './tone.ts'\nexport function Tag({ children }: { children: ReactNode }) { return tone }",
    'app/src/design-system/tone.ts': "export const tone: string = 'muted'",
    'app/src/design-system/Tag.stories.tsx': "import type { Meta } from '@storybook/react-vite'\nimport { Tag } from './index.js'\nconst meta = { title: 'Atoms/Tag' } satisfies Meta\nexport default meta\nexport const Default = {}",
    'app/src/design-system/Tag.test.ts': '',
  }
  for (const path of ['app/src/design-system/Tag.tsx', 'app/src/design-system/tone.ts']) {
    const got = pick([path], typed)
    assert.deepEqual([got.all, got.files], [false, ['./src/design-system/Tag.stories.tsx']], path)
  }
  assert.deepEqual(pick(['app/src/design-system/Tag.stories.tsx'], typed).files, ['./src/design-system/Tag.stories.tsx'])
  assert.deepEqual(pick(['app/src/design-system/Tag.test.ts'], typed).files, [])
})

test('a story file change runs that file and every docs page, since docs link to story ids', () => {
  const got = pick(['app/src/design-system/Chip.stories.tsx'])
  assert.deepEqual([got.files, got.docs], [['./src/design-system/Chip.stories.tsx'], true])
  assert.deepEqual(pick(['app/src/Intro.mdx']).files, ['./src/Intro.mdx'])
})

test('a page story file change that keeps its title, story ids and names runs that file and its own docs, not every docs page', () => {
  const page = 'app/src/pages/Page.stories.tsx'
  const was = "import { Page } from './Page.jsx'\nexport default { title: 'Pages/Workspace' }\nexport const Home = {}\nexport const Inbox = {}"
  const pickFrom = (before, paths = [page]) => withTree({}, root => selectStories(paths, root, undefined, before))
  const kept = pickFrom(() => was.replace('Home = {}', 'Home = { args: { tone: 1 } }'))
  assert.deepEqual([kept.all, kept.files, kept.docs], [false, ['./src/pages/Page.stories.tsx'], false])
  for (const before of [
    () => was.replace('Pages/Workspace', 'Pages/Home'),
    () => was + '\nexport const Removed = {}',
    () => was.replace('export const Inbox = {}', ''),
    () => was.replace('Home = {}', "Home = {\n  name: 'Start',\n}"),
    () => was.replace("title: 'Pages/Workspace'", "title: 'Pages/Workspace',\n  tags: ['!autodocs']"),
    () => null,
    () => undefined,
  ]) assert.equal(pickFrom(before).docs, true, String(before))
  assert.equal(pickFrom(() => was.replace('Default = {}', 'Default = { args: {} }'), ['app/src/design-system/Chip.stories.tsx']).docs, true)
  assert.equal(pickFrom(() => was, ['app/src/design-system/Chip.jsx']).docs, true)
  assert.equal(pick([page]).docs, true)
})

test('story ids read from a story file and an MDX page', () => {
  assert.deepEqual(storyIds("export default { title: 'Pages/X', tags: ['a'] }\nexport const One = {}\nexport function Two() {}\nconst Three = {}", 'a.stories.tsx'), { meta: "Pages/X\nexport default { title: 'Pages/X', tags: ['a'] }", exports: ['One', 'Two'] })
  assert.equal(sameIds('<Meta title="A" />\n# A', '<Meta title="A" />\n# B', 'a.mdx'), true)
  assert.equal(sameIds('<Meta title="A" />', '<Meta title="B" />', 'a.mdx'), false)
  const inline = name => `export default { title: 'Pages/X' }\nexport const Demo = { name: '${name}', render: () => null }\nDemo.storyName = 'Shown'`
  assert.equal(sameIds(inline('Before'), inline('After'), 'a.stories.tsx'), false)
  assert.equal(sameIds(inline('Same'), inline('Same').replace('null', 'undefined'), 'a.stories.tsx'), true)
  assert.equal(sameIds(inline('Same'), inline('Same').replace("'Shown'", "'Other'"), 'a.stories.tsx'), false)
  assert.equal(sameIds(inline("Owner\\'s inbox"), inline("Owner\\'s calendar"), 'a.stories.tsx'), false)
})

test('a file only the app entry loads, a test, Markdown or a file outside app/ runs no story', () => {
  for (const paths of [['app/src/start.js'], ['app/src/main.jsx'], ['app/index.html'], ['app/src/design-system/Button.test.mjs'], ['app/src/design-system/README.md'], ['server/src/main.ts'], ['cli/check.js'], []]) {
    const got = pick(paths)
    assert.deepEqual([got.all, got.files, got.docs], [false, [], false], String(paths))
  }
})

test('fail safe: a file every story loads through the preview runs every story', () => {
  for (const path of ['app/src/design-system/tokens.css', 'app/src/design-system/base.css', 'app/src/design-system/Provider.jsx', 'app/src/design-system/index.js']) {
    const got = pick([path])
    assert.equal(got.all, true, path)
    assert.match(got.reason, /every story loads it through app\/\.storybook\/preview\.jsx/)
  }
})

test('fail safe: CSS and assets count for every story that evaluates the barrel', () => {
  for (const path of ['app/src/design-system/Button.css', 'app/src/design-system/mark.svg']) assert.equal(pick([path]).all, true, path)
})

test('fail safe: Storybook config, check scripts, static files, build config and CI run every story', () => {
  for (const path of [
    'app/.storybook/manager.js', 'app/.storybook/preview.jsx', 'app/scripts/check-stories.mjs', 'app/scripts/story-selection.mjs',
    'app/scripts/check-linear-parity.mjs', 'app/scripts/chrome.mjs', 'app/public/favicon.svg', 'app/src/design-system/fonts/inter.css',
    'app/package.json', 'app/bun.lock', 'app/vite.config.js', 'ci/stories.mjs', 'ci/run.mjs', '.github/workflows/ci.yml',
  ]) {
    const got = pick(['app/src/design-system/Badge.jsx', path])
    assert.equal(got.all, true, path)
    assert.ok(got.reason.startsWith(path), got.reason)
  }
})

test('fail safe: a changed app file in no graph and not on the inert list runs every story', () => {
  const got = pick(['app/src/lib/Orphan.jsx'], { 'app/src/lib/Orphan.jsx': 'export const x = 1' })
  assert.equal(got.all, true)
  assert.match(got.reason, /app\/src\/lib\/Orphan\.jsx is in no story's import graph/)
  for (const path of ['app/src/x.test.mjs', 'app/src/x.test.js', 'app/src/GLOSSARY.md', 'app/src/pages/pack.yml', 'app/src/pages/pack_todo.yml', 'app/src/pages/bot/testing/unsent.ts']) {
    assert.ok(INERT.some(r => r.test(path)), path)
    assert.equal(pick([path], { [path]: '' }).all, false, path)
  }
})

test('fail safe: an import that does not resolve runs every story', () => {
  const got = pick(['app/src/design-system/Chip.jsx'], { 'app/src/design-system/Chip.jsx': "import './Missing.jsx'\nexport function Chip() {}" })
  assert.equal(got.all, true)
  assert.match(got.reason, /app\/src\/design-system\/Chip\.jsx imports \.\/Missing\.jsx/)
  const computed = pick(['app/src/design-system/Chip.jsx'], { 'app/src/design-system/Chip.jsx': 'const x = import(name)\nexport function Chip() {}' })
  assert.equal(computed.all, true)
  assert.match(computed.reason, /cannot follow/)
  const virtual = pick(['app/src/design-system/Chip.jsx'], { 'app/src/design-system/Chip.jsx': "import x from 'virtual:unknown'\nexport function Chip() {}" })
  assert.equal(virtual.all, true)
})

test('fail safe: a graph that throws, or an unreadable diff, runs every story', () => {
  const got = withTree({}, root => selectStories(['app/src/design-system/Chip.jsx'], root, () => { throw new Error('boom') }))
  assert.deepEqual(got, { all: true, reason: 'the story graph failed to build: boom' })
  assert.deepEqual(selectStories(null, repo), { all: true, reason: 'could not read the diff' })
})

test('fail safe: above the share limit every story runs', () => {
  const got = pick(['app/src/design-system/Button.jsx', 'app/src/design-system/Badge.jsx', 'app/src/design-system/Chip.jsx'])
  assert.equal(got.all, true)
  assert.match(got.reason, /^4 of 5 story files are affected/)
})

test('the scanner reads each import form', () => {
  const { deps, reexports, stars, dynamic } = scan(`
import a, { b as c, d } from './a.js'
import * as ns from './ns.js'
import './side.css'
export { e, f as g } from './e.js'
export * from './star.js'
export * as h from './h.js'
const l = () => import('./lazy.js')
const m = import.meta.glob(['./x/*.js', '!./x/skip.js'], { eager: true })
const r = import.meta.glob('./raw/*.jsx', { query: '?raw', import: 'default' })
const u = new URL('./asset.png', import.meta.url)
const n = import(spec)
`, 'code')
  assert.deepEqual(deps.filter(d => d.spec).map(d => [d.spec, d.names, !!d.leaf]), [
    ['./a.js', ['default', 'b', 'd'], false], ['./ns.js', '*', false], ['./side.css', '*', false],
    ['./lazy.js', '*', false], ['./asset.png', '*', true],
  ])
  assert.deepEqual(deps.filter(d => d.glob).map(d => [d.glob, d.leaf]), [[['./x/*.js', '!./x/skip.js'], false], [['./raw/*.jsx'], true]])
  assert.deepEqual(reexports, [{ name: 'e', spec: './e.js', from: 'e' }, { name: 'g', spec: './e.js', from: 'f' }, { name: 'h', spec: './h.js', from: '*' }])
  assert.deepEqual(stars, ['./star.js'])
  assert.deepEqual(dynamic, ['import(s'])
  assert.deepEqual(scan('@import "./a.css";\n.x { background: url(./b.png) } .y { background: url(data:x) }', 'css').deps.map(d => d.spec), ['./a.css', './b.png'])
})

test('globs match the way Vite and Storybook match them', () => {
  assert.ok(globRegExp('app/src/**/*.stories.@(js|jsx)').test('app/src/a/b/X.stories.jsx'))
  assert.ok(globRegExp('app/src/**/*.stories.@(js|jsx)').test('app/src/X.stories.js'))
  assert.ok(!globRegExp('app/src/**/*.stories.@(js|jsx)').test('app/src/X.stories.mdx'))
  assert.ok(globRegExp('app/src/pages/*/feature.json').test('app/src/pages/a/feature.json'))
  assert.ok(!globRegExp('app/src/pages/*/feature.json').test('app/src/pages/a/b/feature.json'))
  assert.ok(globRegExp('a/*.{js,jsx}').test('a/x.jsx'))
})

test('shards follow the estimated story checks, and lanes with nothing to check get none', () => {
  assert.equal(shardsFor('stories', 1), 1)
  assert.equal(shardsFor('stories', PER_SHARD.stories), 1)
  assert.equal(shardsFor('stories', PER_SHARD.stories + 1), 2)
  assert.equal(shardsFor('parity', PER_SHARD.parity + 1), 2)
  for (const lane of ['stories', 'parity']) assert.equal(shardsFor(lane, PER_SHARD[lane] * MAX_SHARDS[lane]), MAX_SHARDS[lane], lane)
  assert.equal(shardsFor('stories', 10_000), MAX_SHARDS.stories)
  assert.equal(shardsFor('parity', 10_000), MAX_SHARDS.parity)
  withTree({}, root => {
    assert.deepEqual(estimate(root, ['app/src/design-system/Button.stories.tsx'], false, 'playground'), { stories: 3, a11y: 1, parity: 0 })
    assert.deepEqual(estimate(root, ['app/src/pages/Page.stories.tsx'], false), { stories: 3, a11y: 2, parity: 2 })
    assert.deepEqual(plan({ all: true }, root), MAX_SHARDS)
    assert.deepEqual(plan({ all: false, files: ['./src/design-system/Chip.stories.tsx'], docs: false }, root), { stories: 1, parity: 0 })
    assert.deepEqual(plan({ all: false, files: [], docs: false }, root), { stories: 0, parity: 0 })
    assert.deepEqual(plan({ all: false, files: [], docs: true }, root), { stories: 1, parity: 0 })
  })
})

test('the a11y count follows how wide the check reads', () => {
  const tag = 'app/src/design-system/Tag.stories.tsx', button = 'app/src/design-system/Button.stories.tsx', page = 'app/src/pages/Page.stories.tsx'
  withTree({ [tag]: "const ROW = { title: 'Send the reminder' }\nexport default { title: 'Molecules/Data display/Tag' }\nexport const Playground = {}\nexport const Tones = {}\nexport const Dark = {}" }, root => {
    const count = width => [tag, button, page].map(file => estimate(root, [file], false, width).a11y)
    assert.deepEqual(count('playground'), [1, 1, 2])
    assert.deepEqual(count('factory'), [3, 1, 2])
    assert.deepEqual(count('parts'), [3, 2, 2])
    assert.deepEqual(count(undefined), count(A11Y_WIDTH))
  })
  assert.ok(Object.hasOwn(A11Y_WIDTHS, A11Y_WIDTH))
  for (const width of Object.keys(A11Y_WIDTHS)) {
    assert.equal(readsA11y({ title: 'Pages/Workflows', playground: false }, width), false, width)
    assert.equal(readsA11y({ title: 'Checks/Access', playground: false }, width), false, width)
    assert.equal(readsA11y({ title: 'Foundations/Color', playground: false }, width), true, width)
  }
})

test('a story file is counted under its own title, not under a title in its sample data', () => {
  const page = "const ISSUE = { title: 'Remind clients' }\nexport default { title: 'Pages/Workspace' }\nexport const Home = {}\nexport const Inbox = {}"
  withTree({ 'app/src/pages/Page.stories.tsx': page }, root => {
    assert.deepEqual(estimate(root, ['app/src/pages/Page.stories.tsx'], false), { stories: 3, a11y: 2, parity: 2 })
  })
  assert.equal(sameIds(page, page.replace('Pages/Workspace', 'Pages/Home'), 'a.stories.tsx'), false)
  assert.equal(sameIds(page, page.replace('Remind clients', 'Remind a client'), 'a.stories.tsx'), true)
  const entry = page.replace('Pages/Workspace', 'App/Unavailable')
  withTree({ 'app/src/Unavailable.stories.tsx': entry }, root => {
    assert.deepEqual(estimate(root, ['app/src/Unavailable.stories.tsx'], false), { stories: 3, a11y: 0, parity: 0 })
  })
  assert.equal(sameIds(entry, entry.replace('App/Unavailable', 'App/Offline'), 'a.stories.tsx'), false)
})

test('the real tree: every story file has a title of its own that the count can read', () => {
  const files = realGraph().stories.filter(path => !path.endsWith('.mdx'))
  assert.deepEqual(files.filter(path => !/^[A-Z][^/]*\/./.test(storyIds(readFileSync(join(repo, path), 'utf8'), path).meta)), [])
})

test('the real tree: every story of the seven Factory parts is read for accessibility', () => {
  const files = realGraph().stories.filter(path => path.endsWith('.tsx')).map(path => [path, readFileSync(join(repo, path), 'utf8')])
  for (const title of FACTORY_PARTS) {
    const found = files.filter(([, text]) => text.includes(`title: '${title}'`))
    assert.equal(found.length, 1, title)
    const [[path, text]] = found
    const stories = storyIds(text, path).exports
    assert.ok(stories.includes('Dark'), `${title} has a story in dark`)
    assert.equal(estimate(repo, [path], false, 'factory').a11y, stories.length, title)
  }
})

test('the real tree: every entry left out of the accessibility check is a story, and the count leaves it out', () => {
  const files = realGraph().stories.filter(path => path.endsWith('.tsx')).map(path => [path, readFileSync(join(repo, path), 'utf8')])
  for (const id of A11Y_LEFT_OUT) {
    const [part, story] = id.split('--')
    const found = files.filter(([, text]) => text.includes(`\n  id: '${part}',`))
    assert.equal(found.length, 1, id)
    const [[path, text]] = found
    const stories = storyIds(text, path).exports
    assert.equal(stories.filter(name => name.toLowerCase() === story.replaceAll('-', '')).length, 1, id)
    assert.equal(estimate(repo, [path], false, 'parts').a11y, stories.length - A11Y_LEFT_OUT.filter(other => other.startsWith(part + '--')).length, id)
  }
})

test('an untitled story file counts toward every lane, so a lane is never dropped by a guess', () => {
  withTree({ 'app/src/design-system/Odd.stories.tsx': "import { Chip } from './index.js'\nexport default {}\nexport { Chip as Default }" }, root => {
    assert.deepEqual(estimate(root, ['app/src/design-system/Odd.stories.tsx'], false), { stories: 2, a11y: 1, parity: 1 })
  })
})

test('the real tree: every story graph resolves and every file under app/src is accounted for', () => {
  const graph = realGraph()
  assert.deepEqual(graph.unresolved, [])
  assert.ok(graph.stories.length > 50, `${graph.stories.length} story files`)
  assert.ok(graph.everyStory.has('app/src/design-system/tokens/tokens.css'))
  assert.ok(graph.everyStory.has('app/src/design-system/provider/DesignSystemProvider.tsx'))
  assert.ok(graph.everyStory.has('app/src/data/seed.ts'))
  const orphans = graph.files.filter(p => p.startsWith('app/src/') && !graph.reached.has(p) && !INERT.some(r => r.test(p)) && !RUNS_EVERY_STORY.some(r => r.match(p)))
  assert.deepEqual(orphans, [], 'files no story, preview or app entry reaches and not on the inert list')
})

test('the real tree: a page file reaches only page stories and a leaf component stays narrow in the design system', () => {
  const graph = realGraph()
  const views = 'app/src/pages/org/Views.tsx'
  const reached = [...graph.storyReach].filter(([, files]) => files.has(views)).map(([story]) => './' + story.slice(4)).sort()
  assert.ok(reached.length > 0 && reached.every(f => /^\.\/(src\/pages|src\/auth|scripts\/flows)\//.test(f)), reached.join(' '))
  const page = selectStories([views], repo, realGraph)
  if (page.all) assert.match(page.reason, new RegExp(`^${reached.length} of ${graph.stories.length} story files are affected, over the \\d+% where`))
  else assert.deepEqual(page.files, reached)
  const leaf = [...graph.storyReach.keys()].find(p => p.endsWith('/Badge.stories.tsx'))
  const badge = leaf.replace('.stories.tsx', '.tsx')
  const system = f => f.includes('src/design-system/')
  const narrow = [...graph.storyReach].filter(([story, files]) => system(story) && files.has(badge)), catalog = graph.stories.filter(system)
  assert.ok(catalog.length > 50, `${catalog.length} design-system story files`)
  assert.ok(narrow.length < catalog.length / 2, `${narrow.length} of ${catalog.length} design-system story files`)
  const got = selectStories([badge], repo, realGraph)
  assert.ok(got.all ? /story files are affected, over the \d+% where/.test(got.reason) : got.files.includes('./' + leaf.slice(4)), got.reason)
})

test('prebuilt story shards receive the locked accessibility checker from the build', () => {
  const workflow = readFileSync(join(repo, '.github/workflows/ci.yml'), 'utf8')
  const [build, rest] = workflow.split('\n  storybook:\n')[1].split('\n  stories:\n')
  const job = rest.split('\n  parity:\n')[0]
  assert.match(build, /run: exec node ci\/run.mjs storybook[\s\S]+cp -RL app\/node_modules\/axe-core app\/storybook-static\/ci-axe-core[\s\S]+actions\/upload-artifact/)
  assert.match(job, /needs: changes\n/)
  assert.match(job, /cache-scope: none\s+browser: 'true'/)
  assert.match(job, /node ci\/storybook-ready\.mjs[\s\S]+actions\/download-artifact[\s\S]+mv app\/storybook-static\/ci-axe-core app\/node_modules\/axe-core[\s\S]+node ci\/run.mjs stories --shard .+ --no-build/)
})

test('the prebuilt parity job runs the same checker with only Node and Chromium', () => {
  const read = file => readFileSync(join(repo, file), 'utf8')
  const workflow = read('.github/workflows/ci.yml')
  const job = workflow.split('\n  parity:\n')[1].split('\n\n  ')[0]
  assert.match(job, /needs: changes\n/)
  assert.match(job, /cache-scope: none\s+browser: 'true'/)
  assert.match(job, /node ci\/storybook-ready\.mjs[\s\S]+node ci\/run\.mjs parity --shard .+ --no-build/)
  const command = JSON.parse(read('app/package.json')).scripts['check:parity']
  assert.ok(read('ci/run.mjs').includes("inApp('check:parity', `" + command))
})

test('the story globs match app/.storybook/main.js', () => {
  const main = readFileSync(join(repo, 'app/.storybook/main.js'), 'utf8')
  const globs = [...main.slice(main.indexOf('stories:'), main.indexOf('addons:')).matchAll(/'([^']+)'/g)].map(m => m[1])
  assert.deepEqual(globs, STORY_GLOBS)
})

test('run.mjs changed --json drops a story lane with nothing to check and sizes the rest', () => {
  const root = tree()
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'CI' && k !== 'GITHUB_STEP_SUMMARY'))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, env, stdio: 'pipe' })
  const run = () => JSON.parse(execFileSync(process.execPath, [join(root, 'ci/run.mjs'), 'changed', '--json'], { cwd: tmpdir(), env, encoding: 'utf8' }))
  try {
    mkdirSync(join(root, 'ci'))
    for (const file of ['changes.mjs', 'checked.mjs', 'failing-lines.mjs', 'quick.mjs', 'parse.mjs', 'run.mjs', 'comments.mjs', 'diff.mjs', 'checks.mjs', 'clean-files.mjs', 'stories.mjs', 'tests.mjs', 'journeys-lane.mjs', 'static-lane.mjs', 'site-lane.mjs', 'factory-lane.mjs', 'shaky.mjs', 'products.mjs']) cpSync(join(import.meta.dirname, file), join(root, 'ci', file))
    cpSync(join(import.meta.dirname, 'remote'), join(root, 'ci/remote'), { recursive: true })
    cpSync(join(import.meta.dirname, 'proof'), join(root, 'ci/proof'), { recursive: true })
    for (const file of ['annotate.mjs', 'roles.mjs']) cpSync(join(import.meta.dirname, 'verify/core', file), join(root, 'ci/verify/core', file))
    cpSync(join(import.meta.dirname, '..', LIST), join(root, LIST))
    mkdirSync(join(root, 'app/scripts'), { recursive: true })
    cpSync(join(import.meta.dirname, '../app/scripts/heavy-slot.mjs'), join(root, 'app/scripts/heavy-slot.mjs'))
    cpSync(join(import.meta.dirname, '../app/scripts/retry-once.mjs'), join(root, 'app/scripts/retry-once.mjs'))
    cpSync(join(import.meta.dirname, '../app/scripts/a11y-width.mjs'), join(root, 'app/scripts/a11y-width.mjs'))
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'base')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')

    writeFileSync(join(root, 'app/src/start.js'), 'export const start = 2')
    const entryOnly = run()
    assert.deepEqual(entryOnly.lanes, ['static', 'ui', 'cli-unit', 'cli', 'site', 'journeys'])
    assert.deepEqual(entryOnly.selection, { all: false, files: [], docs: false, because: [], total: 5 })

    git('checkout', '-q', '--', '.')
    writeFileSync(join(root, 'app/src/design-system/Chip.jsx'), 'export function Chip() { return 1 }')
    const chip = run()
    assert.deepEqual(chip.lanes, ['static', 'ui', 'stories', 'cli-unit', 'cli', 'site', 'docs', 'journeys'])
    assert.deepEqual(chip.shards, { stories: [1], parity: [1] })
    assert.deepEqual(chip.selection.files, ['./src/design-system/Chip.stories.tsx'])

    git('checkout', '-q', '--', '.')
    writeFileSync(join(root, 'app/src/design-system/tokens.css'), ':root { --ink: #111 }')
    const tokens = run()
    assert.deepEqual(tokens.shards, Object.fromEntries(Object.entries(MAX_SHARDS).map(([lane, n]) => [lane, Array.from({ length: n }, (_, i) => i + 1)])))
    assert.ok(tokens.lanes.includes('parity'))
    assert.match(tokens.selection.reason, /tokens\.css changed and every story loads it/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the product aliases match app/vite.config.js, and only the app entries follow them', () => {
  const config = readFileSync(join(repo, 'app/vite.config.js'), 'utf8')
  const aliases = Object.fromEntries([...config.matchAll(/find: \/\^\\\.\\\/([\w.]+?)\\?\.ts\$\/, replacement: fileURLToPath\(new URL\('([^']+)'/g)]
    .map(m => ['app/src/' + m[1] + '.ts', 'app/' + m[2]]))
  assert.deepEqual(aliases, PRODUCT_ALIASES)
  const graph = realGraph()
  for (const target of Object.values(PRODUCT_ALIASES)) {
    assert.ok(graph.appReach.has(target), target)
    assert.ok(![...graph.storyReach.values()].some(r => r.has(target)), target)
  }
})
