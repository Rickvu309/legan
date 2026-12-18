import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { planFeature, writeFeature } from '../create.js'
import { checkout, fails, json, repo, run } from './checkout.js'

const ALL_TEMPLATES = ['collection', 'issues', 'settings', 'table', 'detail', 'board']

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

test('discovers all 144 public exports, CSS utilities, intents and rich show metadata', async () => {
  const cwd = join(repo, 'app/src/pages')
  const templates = json(cwd, 'list', '--layer', 'Templates')
  assert.ok(templates.some(part => part.exports.includes('Collection')))
  assert.ok(templates.every(part => part.layer === 'Templates'))

  const allParts = json(cwd, 'list')
  const indexed = new Set(allParts.flatMap(p => p.exports))
  const { inspectModule } = await import(join(repo, 'app/scripts/atomic-design.mjs'))
  const entry = inspectModule(readFileSync(join(repo, 'app/src/design-system/index.js'), 'utf8'))
  const publicExports = entry.reexports.flatMap(r => r.names)
  for (const name of publicExports) {
    assert.ok(indexed.has(name), `Missing public export ${name} from legan-ds list`)
  }
  for (const cls of ['.type-title', '.type-reading', '.type-section', '.type-caption', '.type-id', '.spacer', '.sr-only', '.halo']) {
    assert.ok(indexed.has(cls), `Missing CSS utility ${cls} from legan-ds list`)
  }

  assert.ok(json(cwd, 'list', '--layer', 'hooks').some(p => p.exports.includes('useHotkey')))
  assert.ok(json(cwd, 'list', '--layer', 'utilities').some(p => p.exports.includes('DesignSystemProvider')))
  assert.ok(json(cwd, 'list', '--for', 'kanban').some(p => p.exports.includes('Board')))
  assert.ok(json(cwd, 'list', '--for', 'modal').some(p => p.exports.includes('FormDialog')))
  assert.ok(json(cwd, 'list', '--for', 'bulk').some(p => p.exports.includes('SelectionBar')))
  assert.ok(json(cwd, 'list', '--for', 'inspector').some(p => p.exports.includes('PropertyList')))
  assert.ok(json(cwd, 'list', '--for', 'hotkey').some(p => p.exports.includes('useHotkey')))
  assert.ok(json(cwd, 'list', '--for', 'loading').some(p => p.exports.includes('Skeleton')))
  assert.ok(json(cwd, 'list', '--for', 'confirm delete')[0].exports.includes('confirmDialog'))
  assert.ok(json(cwd, 'list', '--for', 'more menu')[0].exports.includes('ActionMenu'))
  assert.ok(json(cwd, 'list', '--for', 'detail page inspector')[0].exports.includes('DetailView'))
  for (const name of ['DetailView', 'ActionMenu', 'ConfirmDialog']) {
    const part = json(cwd, 'show', name)
    assert.ok(part.description.length > 0 && part.stories.includes('Playground'), name + ' needs a description and a Playground')
  }

  const button = json(cwd, 'show', 'Button')
  assert.equal(button.importLine, "import { Button } from '../../design-system'")
  assert.ok(button.description.length > 0)
  assert.ok(button.props.some(p => p.name === 'kind' && p.default === '"secondary"' && p.options?.includes('primary')))
  assert.ok(button.stories.includes('Playground') && button.stories.includes('Primary'))
  assert.ok(button.uses.length > 0 && button.usedBy.length > 0)
  assert.ok(button.usages.length > 0 && button.usages[0].file.startsWith('src/pages/'))
  assert.match(run(cwd, 'show', 'Button', '--props').stdout, /kind/)
  assert.match(run(cwd, 'show', 'Button', '--usages').stdout, /src\/pages\//)
  assert.match(run(cwd, 'show', 'Button', '--source').stdout, /export const Button/)

  const avatar = json(cwd, 'show', 'AvatarStack')
  assert.ok(avatar.exports.includes('Avatar'))
  assert.match(avatar.docs, /^https:\/\/design\.legan\.app\/\?path=\/docs\/.+--docs$/)
  assert.match(avatar.code, /from '\.\.\/\.\.\/design-system'/)
  assert.equal(run(cwd, 'show', 'AvatarStack', '--code').stdout.trim(), avatar.code)

  const hotkey = json(cwd, 'show', 'useHotkey')
  assert.equal(hotkey.layer, 'Hooks')
  assert.ok(hotkey.source.includes('useHotkey'))

  const typo = json(cwd, 'show', '.type-title')
  assert.equal(typo.layer, 'Utilities')

  fails(cwd, /Unknown part/, 'show', 'MissingPart')
  fails(cwd, /--layer/, 'list', '--layer', 'invalid')
})

test('reads semantic tokens with reverse value lookup, semantic icons and routes', () => {
  const roles = json(repo, 'tokens', 'accent')
  const accent = roles.find(token => token.name === '--accent')
  assert.ok(accent.light && accent.dark && accent.category === 'accent' && accent.role)
  assert.ok(json(repo, 'tokens', 'text').some(token => token.name === '--text-sm' && token.value === '13px'))
  assert.ok(json(repo, 'tokens', '13px').some(token => token.name === '--text-sm'))
  const fortyFour = json(repo, 'tokens', '44px')
  assert.ok(fortyFour.some(token => token.name === '--space-11' && token.value === '44px'))
  assert.ok(fortyFour.some(token => token.name === '--row-height' && token.resolved === '44px'))
  assert.ok(json(repo, 'tokens', '#288164').some(token => token.name === '--accent'))
  const radii = json(repo, 'tokens', '--category', 'radius')
  assert.ok(radii.length > 0 && radii.every(token => token.category === 'radius'))
  const motion = json(repo, 'tokens', '--category', 'motion')
  assert.ok(motion.length > 0 && motion.every(token => token.category === 'motion'))
  fails(repo, /--category/, 'tokens', '--category', 'bogus')

  assert.ok(json(repo, 'icons', 'BELL').some(icon => icon.name === 'bell'))
  assert.ok(json(repo, 'icons', 'delete').some(icon => icon.name === 'trash'))
  assert.ok(json(repo, 'icons', 'add').some(icon => icon.name === 'plus'))
  const editIcons = json(repo, 'icons', 'edit').map(i => i.name)
  assert.ok(editIcons.includes('pencil') && editIcons.includes('compose'))
  assert.ok(json(repo, 'icons', 'settings').some(icon => icon.name === 'railSettings'))
  assert.ok(json(repo, 'icons', 'x').some(icon => icon.name === 'close'))
  assert.ok(json(repo, 'icons', 'search').some(icon => icon.name === 'search'))

  const routes = json(repo, 'routes')
  assert.ok(routes.some(r => r.path === '/team/:id' && r.area === 'org'))
  assert.ok(routes.some(r => r.path === '/issues' && r.area === 'issues-list'))
})

test('lists the classes the parity check holds to Linear values', () => {
  const all = json(repo, 'parity')
  const title = all.find(r => r.selector === '.type-title')
  assert.equal(title.role, 'typography.documentTitle')
  assert.equal(title.expected.size, 24)
  assert.match(title.linear, /24px\/32px 600/)
  const heights = json(repo, 'parity', '--check', 'height')
  assert.ok(heights.length > 3 && heights.every(r => r.check === 'height'))
  assert.equal(heights.find(r => r.selector === '.row').linear, '44px')
  assert.ok(heights.some(r => r.unmeasured && r.linear === 'not measured'))
  assert.deepEqual(json(repo, 'parity', 'detailview').map(r => r.expected).sort(), [363, 610])
  assert.match(run(repo, 'parity', 'board').stdout, /\.board-card-title\s+type\s+13px\/16px 500/)
  fails(repo, /Unknown check/, 'parity', '--check', 'color')
})

test('provides 10 golden recipes using only real design system exports', async () => {
  const list = json(repo, 'recipe')
  assert.equal(list.length, 10)
  const names = list.map(r => r.name)
  for (const expected of [
    'filterable-list', 'detail-inspector', 'popover-menu', 'form-dialog', 'confirm-delete',
    'keyboard-list-nav', 'bulk-selection', 'settings-form', 'data-table', 'dual-board-list',
  ]) {
    assert.ok(names.includes(expected), `Missing recipe ${expected}`)
  }
  const { inspectModule } = await import(join(repo, 'app/scripts/atomic-design.mjs'))
  const entry = inspectModule(readFileSync(join(repo, 'app/src/design-system/index.js'), 'utf8'))
  const exported = new Set(entry.reexports.flatMap(r => r.names))
  for (const { name } of list) {
    const recipe = json(repo, 'recipe', name)
    assert.ok(recipe.code && recipe.shortcuts.length > 0 && recipe.layoutRules.length > 0 && recipe.states.length > 0)
    for (const sym of recipe.imports) {
      assert.ok(exported.has(sym), `Recipe ${name} references unknown export ${sym}`)
    }
    assert.doesNotMatch(recipe.code, /[\u2014\u00b7]/u)
  }
  fails(repo, /Unknown recipe/, 'recipe', 'does-not-exist')
})

test('audit catches every craft violation and exits nonzero on errors or strict warnings', t => {
  const { root, pages } = checkout(t)
  const dir = join(pages, 'qa-audit-target')
  mkdirSync(dir)
  writeFileSync(join(dir, 'styles.css'), [
    '.qa-box {',
    '  padding: 12px;',
    '  font-size: 13px;',
    '  border-radius: 6px;',
    '  transition: opacity 500ms ease;',
    '}',
    '.qa-box:hover { background: #eeeeee; }',
    '.qa-box:focus { outline: 2px solid var(--accent); }',
  ].join('\n') + '\n')
  writeFileSync(join(dir, 'index.jsx'), [
    "import { Button, EmptyState, IconButton, PrefixInput, Row, Select } from '../../design-system'",
    "import { insert } from '../../lib/store.js'",
    'export const routes = [{ path: "/qa-audit", Component: QaAuditPage }]',
    'export function QaAuditPage({ items }) {',
    '  const add = () => insert("items", { id: "1" })',
    '  return (',
    '    <div style={{ padding: 16, fontSize: 14, borderRadius: 8, maxWidth: 680, color: "#111111" }}>',
    '      <a href={"#/issue/" + items[0]?.id}>Open</a>',
    '      <Button variant="primary" onClick={add}>Add</Button>',
    '      <IconButton variant="ghost" icon="plus" label="Add" />',
    '      <Select aria-label="Status" options={[]} />',
    '      <PrefixInput ariaLabel="Search" />',
    '      <EmptyState title="Nothing here" description="Add one to start." />',
    '      <Row label="Item" />',
    '      <table><tbody>{items.map(i => <tr key={i.id}><td><button>{i.name}</button></td></tr>)}</tbody></table>',
    '    </div>',
    '  )',
    '}',
  ].join('\n') + '\n')

  const res = run(root, 'audit', 'qa-audit-target', '--json')
  assert.equal(res.status, 1)
  const report = JSON.parse(res.stdout)
  assert.equal(report.passed, false)
  const rules = new Set(report.findings.map(f => f.rule))
  for (const expected of [
    'css/raw-spacing', 'css/raw-font-size', 'css/raw-radius',
    'css/bare-focus-outline', 'css/raw-hover-color', 'css/motion-duration-cap',
    'routing/raw-hash-link', 'ds/raw-primitive', 'ds/prop-trap', 'ds/inline-style', 'craft/missing-states',
  ]) {
    assert.ok(rules.has(expected), `Expected audit to flag ${expected}, got: ${[...rules].join(', ')}`)
  }
  const propTraps = report.findings.filter(f => f.rule === 'ds/prop-trap')
  assert.deepEqual(propTraps.map(f => f.message.match(/^<(\w+ [\w-]+)=/)[1]).sort(), ['EmptyState description', 'PrefixInput ariaLabel', 'Row label'])
  assert.ok(propTraps.some(f => f.fix === 'Replace description with text on EmptyState.'))
  assert.ok(report.findings.some(f => f.rule === 'css/raw-spacing' && f.fix.includes('var(--space-3)')))
  assert.ok(report.findings.some(f => f.rule === 'css/raw-radius' && f.fix.includes('var(--r-md)')))
  assert.ok(report.findings.some(f => f.rule === 'routing/raw-hash-link' && f.fix.includes('hrefTo')))

  writeFileSync(join(dir, 'warn-only.css'), '.qa-warn { gap: 8px; }\n')
  const warnRes = run(root, 'audit', join(dir, 'warn-only.css'), '--json')
  assert.equal(warnRes.status, 0)
  const strictRes = run(root, 'audit', join(dir, 'warn-only.css'), '--strict', '--json')
  assert.equal(strictRes.status, 1)
})

test('audit points hand-rolled more menus and confirmations to ActionMenu and confirmDialog', t => {
  const { root, pages } = checkout(t)
  const dir = join(pages, 'qa-hand-rolled')
  mkdirSync(dir)
  writeFileSync(join(dir, 'Rolled.jsx'), [
    "import { Button, Dialog, IconButton, Menu, openDialog, usePopover } from '../../design-system'",
    'export function RowActions({ items }) {',
    '  const p = usePopover()',
    '  return (',
    '    <>',
    '      <IconButton ref={p.ref} icon="more" label="More actions" aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle} />',
    '      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} />}',
    '    </>',
    '  )',
    '}',
    'export function confirmRemove(onConfirm, danger) {',
    '  openDialog(close => (',
    '    <Dialog title="Remove?" onClose={close} footer={<>',
    '      <Button kind="ghost" onClick={close}>Cancel</Button>',
    "      <Button kind={danger ? 'danger' : 'primary'} onClick={() => { close(); onConfirm() }}>Remove</Button>",
    '    </>}>Gone for good.</Dialog>',
    '  ))',
    '}',
  ].join('\n') + '\n')
  writeFileSync(join(dir, 'Fine.jsx'), [
    "import { ActionMenu, Button, Dialog, IconButton, confirmDialog } from '../../design-system'",
    'export function Fine({ items, close, save, id }) {',
    '  return (',
    '    <>',
    '      <ActionMenu items={items} label="More actions" />',
    '      <ActionMenu items={items} label="Documents menu">',
    '        {({ ref, open, onClick }) => <IconButton ref={ref} icon="more" label="Documents menu" aria-haspopup="menu" aria-expanded={open} onClick={onClick} />}',
    '      </ActionMenu>',
    '      <IconButton icon="more" label="Open details" onClick={close} />',
    '      <Dialog title="Rename" onClose={close} footer={<>',
    '        <Button kind="ghost" onClick={close}>Cancel</Button>',
    '        <Button form={id} type="submit" kind="primary">Save</Button>',
    '      </>}>Name</Dialog>',
    '      <Button onClick={() => confirmDialog({ title: "Remove?", onConfirm: save })}>Remove</Button>',
    '    </>',
    '  )',
    '}',
  ].join('\n') + '\n')

  const rolledRun = run(root, 'audit', join(dir, 'Rolled.jsx'), '--json')
  assert.equal(rolledRun.status, 1)
  const rolled = JSON.parse(rolledRun.stdout)
  const found = rolled.findings.map(f => f.rule)
  assert.deepEqual(found.filter(rule => rule.startsWith('craft/hand-rolled')).sort(), ['craft/hand-rolled-confirm', 'craft/hand-rolled-menu'])
  assert.ok(rolled.findings.some(f => f.rule === 'craft/hand-rolled-menu' && f.fix.includes('ActionMenu')))
  assert.ok(rolled.findings.some(f => f.rule === 'craft/hand-rolled-confirm' && f.fix.includes('confirmDialog')))
  assert.ok(rolled.findings.filter(f => f.rule.startsWith('craft/hand-rolled')).every(f => f.severity === 'error'))
  assert.equal(run(root, 'audit', join(dir, 'Rolled.jsx'), '--strict', '--json').status, 1)
  const quiet = run(root, 'audit', join(dir, 'Rolled.jsx'), '--quiet')
  assert.equal(quiet.status, 1)
  assert.match(quiet.stdout, /craft\/hand-rolled-menu/)
  assert.doesNotMatch(quiet.stdout, /\swarning\s/)

  const fine = json(root, 'audit', join(dir, 'Fine.jsx'))
  assert.deepEqual(fine.findings.filter(f => f.rule.startsWith('craft/hand-rolled')), [])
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

test('all 6 generated templates pass strict checks, audit with score 100 and pack boundaries', t => {
  const { root, app, pages } = checkout(t)
  const slugs = []
  for (const template of ALL_TEMPLATES) {
    const slug = 'qa-' + template
    slugs.push(slug)
    const result = json(root, 'create', slug, '--template', template)
    assert.equal(result.template, template)
    assert.equal(result.feature.to, '/' + slug)
    assert.ok(existsSync(join(pages, slug, 'pack.yml')))
  }
  const boundaries = spawnSync(process.execPath, [join(app, 'node_modules/ts-packwerk/bin/ts-packwerk.js'), 'check'], { cwd: root, encoding: 'utf8' })
  assert.equal(boundaries.status, 0, boundaries.stdout + boundaries.stderr)
  assert.match(boundaries.stdout, / 0 new violations, 0 stale todos/)
  assert.deepEqual(json(root, 'check').checks, ['Tokens', 'Icons', 'Design system'])

  const auditResult = json(root, 'audit', ...slugs, '--strict')
  assert.equal(auditResult.passed, true, JSON.stringify(auditResult.findings, null, 2))
  assert.equal(auditResult.score, 100)
  assert.equal(auditResult.summary.total, 0)

  fails(root, /No Storybook build/, 'check', 'qa-collection', '--no-build')
  fails(root, /No feature metadata/, 'check', 'missing')
  const path = join(pages, 'qa-issues', 'index.jsx')
  writeFileSync(path, "import { Button } from '../../design-system/components/actions/Button/Button.jsx'\n")
  fails(root, /Missing route/, 'check', 'qa-issues')
  fails(root, /deep import/, 'check')
})
