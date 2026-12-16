import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { planFeature, writeFeature } from '../create.js'
import { checkout, fails, json, repo, run } from './checkout.js'

test('help and version work outside Legan, invalid commands exit nonzero', () => {
  assert.match(run(tmpdir(), '--help').stdout, /LeganDsCli/)
  assert.match(run(tmpdir(), '-v').stdout, /^\d+\.\d+\.\d+/)
  assert.equal(json(tmpdir(), '--version').version, run(tmpdir(), '-v').stdout.trim())
  fails(tmpdir(), /Legan checkout/, 'routes')
  fails(repo, /Legan checkout/, 'routes', '--root', 'wrong-directory')
  fails(repo, /Unknown command/, 'creat')
  fails(repo, /Usage/, 'create')
  fails(repo, /does not apply/, 'list', '--dry-run')
  fails(repo, /once/, 'create', 'triage', '--title', 'One', '--title', 'Two')
  fails(repo, /Unexpected argument/, 'icons', 'one', 'two')
})

test('discovers the real Storybook examples and public exports from a nested folder', () => {
  const cwd = join(repo, 'app/src/pages')
  const templates = json(cwd, 'list', '--layer', 'Templates')
  assert.ok(templates.some(part => part.exports.includes('Collection')))
  assert.ok(templates.every(part => part.layer === 'Templates'))
  const part = json(cwd, 'show', 'AvatarStack')
  assert.ok(part.exports.includes('Avatar'))
  assert.match(part.docs, /^https:\/\/design\.legan\.app\/\?path=\/docs\/.+--docs$/)
  assert.match(part.code, /from '\.\.\/\.\.\/design-system'/)
  assert.equal(run(cwd, 'show', 'AvatarStack', '--code').stdout.trim(), part.code)
  fails(cwd, /Unknown part/, 'show', 'MissingPart')
  fails(cwd, /--layer/, 'list', '--layer', 'invalid')
})

test('reads token values, icon names, literal routes and parameterized routes', () => {
  const roles = json(repo, 'tokens', 'accent')
  const accent = roles.find(token => token.name === '--accent')
  assert.ok(accent.light && accent.dark)
  assert.ok(json(repo, 'tokens', 'text').some(token => token.name === '--text-sm' && token.value))
  assert.ok(json(repo, 'icons', 'BELL').includes('bell'))
  const routes = json(repo, 'routes')
  assert.ok(routes.some(r => r.path === '/team/:id' && r.area === 'org'))
  assert.ok(routes.some(r => r.path === '/issues' && r.area === 'issues-list'))
})

test('dry run previews the exact output, including safe JSX and a custom route', t => {
  const { root, app, pages } = checkout(t)
  const label = 'Client’s "Q2" notes $& __ID__'
  const args = ['create', 'q2-notes', '--title', label, '--item', 'note', '--icon', 'bell', '--route', '/q2/notes']
  const plan = json(tmpdir(), ...args, '--root', root, '--dry-run')
  const dir = join(pages, 'q2-notes')
  assert.equal(plan.dryRun, true)
  assert.equal(existsSync(dir), false)
  assert.deepEqual(plan.feature, { key: 'q2-notes', label, item: 'note', icon: 'bell', to: '/q2/notes' })
  assert.match(plan.sources['index.jsx'], /function Q2NotesPage\(\)/)
  assert.ok(plan.sources['Feature.stories.jsx'].includes(JSON.stringify('Pages/Features/' + label)))
  const result = json(pages, ...args)
  assert.equal(result.dryRun, false)
  assert.equal(result.sources, undefined)
  assert.equal(result.files.length, 5)
  for (const [file, expected] of Object.entries(plan.sources)) {
    assert.equal(readFileSync(join(dir, file), 'utf8'), expected)
  }
  assert.ok(result.storyUrl.endsWith('pages-feature-q2-notes--page'))
  assert.deepEqual(json(app, 'routes', 'q2-notes'), [{ area: 'q2-notes', path: '/q2/notes' }])
  fails(root, /already exists/, ...args)
  fails(root, /already in the sidebar/, 'create', 'other', '--title', label)
  fails(root, /conflicts/, 'create', 'other', '--route', '/q2/notes')
  assert.equal(existsSync(join(pages, 'other')), false)
})

test('rejects invalid inputs, unsafe directory names and existing routes before writing', t => {
  const { root, pages } = checkout(t)
  const original = readdirSync(pages)
  for (const [pattern, ...args] of [
    [/lowercase/, '../other'], [/lowercase/, 'two--words'], [/lowercase/, 'BadName'],
    [/already exists/, 'org'], [/--template/, 'qa', '--template', 'constructor'],
    [/--item/, 'qa', '--template', 'settings', '--item', 'task'],
    [/--title/, 'qa', '--title', 'two\nlines'], [/slash/, 'qa', '--title', 'a/b'],
    [/sidebar/, 'home'], [/sidebar/, 'qa', '--title', 'Issues'], [/Unknown icon/, 'qa', '--icon', 'noSuchIcon'],
    [/product name/, 'qa', '--title', 'Workbench'], [/middle dots/, 'qa', '--item', 'one\u00b7two'],
    [/static path/, 'qa', '--route', '/a/../b'], [/static path/, 'qa', '--route', '/foo?tab=2'],
    ...['/auth/start', '/signup', '/login', '/design-system'].map(path => [/reserved/, 'qa', '--route', path]),
    ...['/issues', '/views', '/project/launch', '/team/mkt/issues'].map(path => [/conflicts/, 'qa', '--route', path]),
  ]) fails(root, pattern, 'create', ...args)
  assert.deepEqual(readdirSync(pages), original)
  symlinkSync(root, join(pages, 'symlink'), 'junction')
  fails(root, /already exists/, 'create', 'symlink')
  assert.equal(existsSync(join(root, 'feature.json')), false)
})

test('explains broken manifests and missing design system exports before writing', t => {
  const { root, app, pages } = checkout(t)
  const index = join(app, 'src/design-system/index.js')
  const original = readFileSync(index, 'utf8')
  writeFileSync(index, original.replace('export { Collection }', 'export { Collection as NewCollection }'))
  fails(root, /Missing design system export Collection/, 'create', 'qa-collection')
  assert.equal(existsSync(join(pages, 'qa-collection')), false)
  writeFileSync(index, original)
  json(root, 'create', 'qa-collection')
  const manifest = join(pages, 'qa-collection', 'feature.json')
  writeFileSync(manifest, '{')
  fails(root, /qa-collection.*feature.json/, 'routes')
  writeFileSync(manifest, JSON.stringify({ key: 'other' }))
  fails(root, /folder name/, 'check', 'qa-collection')
  writeFileSync(manifest, JSON.stringify({ key: 'qa-collection', label: 'Reports', icon: 'file', to: '/issues' }))
  fails(root, /conflicts/, 'check', 'qa-collection')
})

test('a racing creator keeps its files and an interrupted write leaves no partial feature', async t => {
  const { app, pages } = checkout(t)
  const plan = await planFeature(app, 'racing-creator')
  const dir = join(pages, 'racing-creator')
  mkdirSync(dir)
  const path = join(dir, 'index.jsx')
  writeFileSync(path, '// existing work')
  assert.throws(() => writeFeature(app, plan), { code: 'EEXIST' })
  assert.equal(readFileSync(path, 'utf8'), '// existing work')
  const partial = await planFeature(app, 'partial-write')
  partial.sources['index.jsx'] = null
  assert.throws(() => writeFeature(app, partial), { code: 'ERR_INVALID_ARG_TYPE' })
  assert.equal(existsSync(join(pages, 'partial-write')), false)
})

test('all generated pages pass strict checks and a broken import fails the command', t => {
  const { root, app, pages } = checkout(t)
  for (const template of ['collection', 'settings', 'issues']) {
    const slug = 'qa-' + template
    const result = json(root, 'create', slug, '--template', template)
    assert.equal(result.template, template)
    assert.equal(result.feature.to, '/' + slug)
    assert.ok(existsSync(join(pages, slug, 'pack.yml')))
  }
  const boundaries = spawnSync(process.execPath, [join(app, 'node_modules/ts-packwerk/bin/ts-packwerk.js'), 'check'], { cwd: root, encoding: 'utf8' })
  assert.equal(boundaries.status, 0, boundaries.stdout + boundaries.stderr)
  assert.match(boundaries.stdout, / 0 new violations, 0 stale todos/)
  assert.deepEqual(json(root, 'check').checks, ['Tokens', 'Icons', 'Design system'])
  fails(root, /No feature metadata/, 'check', 'missing')
  const path = join(pages, 'qa-issues', 'index.jsx')
  writeFileSync(path, "import { Button } from '../../design-system/components/actions/Button/Button.jsx'\n")
  fails(root, /Missing route/, 'check', 'qa-issues')
  fails(root, /deep import/, 'check')
})
