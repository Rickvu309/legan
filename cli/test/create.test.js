import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { planFeature, writeFeature } from '../create.js'
import { checkout, fails, json, run } from './checkout.js'
import { failsHere, jsonHere, runHere } from './here.js'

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
    "import { insert } from '../../lib/store.ts'",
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
    'css/bare-focus-outline', 'css/raw-hover-color', 'css/motion-duration-cap', 'css/motion-token-only', 'css/motion-explicit-easing',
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

test('audit points hand-rolled more menus and confirmations to ActionMenu and confirmDialog', async t => {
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

  const rolledRun = await runHere(root, 'audit', join(dir, 'Rolled.jsx'), '--json')
  assert.equal(rolledRun.status, 1)
  const rolled = JSON.parse(rolledRun.stdout)
  const found = rolled.findings.map(f => f.rule)
  assert.deepEqual(found.filter(rule => rule.startsWith('craft/hand-rolled')).sort(), ['craft/hand-rolled-confirm', 'craft/hand-rolled-menu'])
  assert.ok(rolled.findings.some(f => f.rule === 'craft/hand-rolled-menu' && f.fix.includes('ActionMenu')))
  const confirmation = rolled.findings.find(f => f.rule === 'craft/hand-rolled-confirm')
  assert.ok(confirmation.fix.includes('confirmDialog'))
  assert.ok(confirmation.fix.includes("tone: 'danger'"))
  assert.ok(rolled.findings.filter(f => f.rule.startsWith('craft/hand-rolled')).every(f => f.severity === 'error'))
  assert.equal((await runHere(root, 'audit', join(dir, 'Rolled.jsx'), '--strict', '--json')).status, 1)
  const quiet = await runHere(root, 'audit', join(dir, 'Rolled.jsx'), '--quiet')
  assert.equal(quiet.status, 1)
  assert.match(quiet.stdout, /craft\/hand-rolled-menu/)
  assert.doesNotMatch(quiet.stdout, /\swarning\s/)

  const fine = await jsonHere(root, 'audit', join(dir, 'Fine.jsx'))
  assert.deepEqual(fine.findings.filter(f => f.rule.startsWith('craft/hand-rolled')), [])
})

test('audit runs the code rules on .tsx and sees through as, ! and satisfies', t => {
  const { root, pages } = checkout(t)
  const dir = join(pages, 'qa-typed-rules')
  mkdirSync(dir)
  writeFileSync(join(dir, 'Typed.tsx'), [
    "import type { CSSProperties } from 'react'",
    "import { Icon } from '../../design-system'",
    "import { Button } from '../../design-system/components/actions/Button/Button.tsx'",
    'export function Typed({ items }: { items?: string[] }) {',
    '  return (',
    "    <div style={{ padding: 8 } as CSSProperties}>",
    '      <Icon name="qaMissingIcon" />',
    "      <Icon name={'qaCastIcon' as const} />",
    "      <Icon name={'qaBangIcon'!} />",
    '      <Icon name="issues" />',
    '      <p>Open Workbench</p>',
    "      <p>{'Back to Workbench' satisfies string}</p>",
    '      {items!.map(item => <Button key={item}>{item}</Button>)}',
    '    </div>',
    '  )',
    '}',
  ].join('\n') + '\n')

  const result = run(root, 'audit', join(dir, 'Typed.tsx'), '--json')
  assert.equal(result.status, 1)
  const { findings } = JSON.parse(result.stdout)
  const messages = rule => findings.filter(f => f.rule === rule).map(f => f.message)
  assert.deepEqual(messages('icons/valid-icon-references'), ['Unknown icon "qaMissingIcon".', 'Unknown icon "qaCastIcon".', 'Unknown icon "qaBangIcon".'])
  assert.deepEqual(messages('ds/entry-only-imports'), ["Deep import '../../design-system/components/actions/Button/Button.tsx' bypasses the design system entry."])
  assert.deepEqual(messages('brand/no-workbench-copy'), ['Visible copy says "Workbench": "Open Workbench".', 'Visible copy says "Workbench": "Back to Workbench".'])
  assert.deepEqual(messages('ds/inline-style'), ['Inline style sets literal spacing padding.'])
  assert.ok([...messages('icons/valid-icon-references'), ...messages('ds/entry-only-imports'), ...messages('brand/no-workbench-copy')]
    .every(message => findings.find(f => f.message === message).severity === 'error'))

  writeFileSync(join(dir, 'Entry.tsx'), "import { Button } from '../../design-system/signin.ts'\nexport const Entry = () => <Button>Go</Button>\n")
  assert.deepEqual(json(root, 'audit', join(dir, 'Entry.tsx')).findings.filter(f => f.rule === 'ds/entry-only-imports'), [])
})

test('audit counts a token set only from a .tsx or .ts style object as defined', t => {
  const { root, pages } = checkout(t)
  const dir = join(pages, 'qa-typed-tokens')
  mkdirSync(dir)
  writeFileSync(join(dir, 'typed.css'), '.qa-typed { top: var(--qa-typed-top); left: var(--qa-typed-left); right: var(--qa-typed-missing); }\n')
  writeFileSync(join(dir, 'Typed.tsx'), [
    "import type { CSSProperties } from 'react'",
    "const style: CSSProperties & { '--qa-typed-top': string } = { '--qa-typed-top': '4px' }",
    'export const Typed = () => <div className="qa-typed" style={style} />',
  ].join('\n') + '\n')
  writeFileSync(join(dir, 'place.ts'), "export const place = (el: HTMLElement) => el.style.setProperty('--qa-typed-left', '2px')\n")
  const undefinedTokens = run(root, 'audit', join(dir, 'typed.css'), '--json')
  const named = JSON.parse(undefinedTokens.stdout).findings.filter(f => f.rule === 'tokens/undefined-token').map(f => f.message)
  assert.deepEqual(named, ['Undefined CSS token --qa-typed-missing.'])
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
  assert.match(plan.sources['index.tsx'], /function Q2NotesPage\(\)/)
  assert.ok(plan.sources['Feature.stories.tsx'].includes(JSON.stringify('Pages/Features/' + label)))
  const result = json(pages, ...args)
  assert.equal(result.dryRun, false)
  assert.equal(result.sources, undefined)
  assert.equal(result.files.length, 5)
  for (const [file, expected] of Object.entries(plan.sources)) {
    assert.equal(readFileSync(join(dir, file), 'utf8'), expected)
  }
  assert.ok(result.storyUrl.endsWith('pages-feature-q2-notes--page'))
  assert.deepEqual(json(app, 'routes', 'q2-notes'), [{ area: 'q2-notes', path: '/q2/notes', entry: 'index.tsx' }])
  fails(root, /already exists/, ...args)
  fails(root, /already in the sidebar/, 'create', 'other', '--title', label)
  fails(root, /conflicts/, 'create', 'other', '--route', '/q2/notes')
  assert.equal(existsSync(join(pages, 'other')), false)
})

test('rejects invalid inputs, unsafe directory names and existing routes before writing', async t => {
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
  ]) await failsHere(root, pattern, 'create', ...args)
  assert.deepEqual(readdirSync(pages), original)
  symlinkSync(root, join(pages, 'symlink'), 'junction')
  fails(root, /already exists/, 'create', 'symlink')
  assert.equal(existsSync(join(root, 'feature.json')), false)
})

test('explains broken manifests and missing design system exports before writing', t => {
  const { root, app, pages } = checkout(t)
  const index = join(app, 'src/design-system/index.ts')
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
  const path = join(dir, 'index.tsx')
  writeFileSync(path, '// existing work')
  assert.throws(() => writeFeature(app, plan), { code: 'EEXIST' })
  assert.equal(readFileSync(path, 'utf8'), '// existing work')
  const partial = await planFeature(app, 'partial-write')
  partial.sources['index.tsx'] = null
  assert.throws(() => writeFeature(app, partial), { code: 'ERR_INVALID_ARG_TYPE' })
  assert.equal(existsSync(join(pages, 'partial-write')), false)
})

test('a comment masks only its own span and preserves later copy and CSS declaration lines', t => {
  const { root, pages } = checkout(t)
  const file = join(pages, 'Copy.ts')
  writeFileSync(file, [
    "const link = 'https://example.com' // &mdash;",
    '/* &mdash;',
    '&middot; */',
    "export const title = '&mdash;'",
    'export const detail = `/* &middot; */`',
  ].join('\r\n'))
  const css = join(pages, 'Spacing.css')
  writeFileSync(css, [
    '/* ignored',
    '   font-size: 11px; */',
    '.empty {}',
    '@media (width < 600px) {',
    '  .row { color: var(--body);',
    '    font-size: 14px;',
    '    padding: 8px; }',
    '}',
    '.next {',
    '  font-size: 12px; padding: 8px;',
    '}',
  ].join('\r\n'))
  const { findings } = JSON.parse(run(root, 'audit', file, css, '--json').stdout)
  assert.deepEqual(findings.filter(f => f.rule.startsWith('copy/')).map(f => [f.rule, f.line]), [
    ['copy/no-em-dash', 4],
    ['copy/no-middle-dot', 5],
  ])
  const lines = rule => findings.filter(f => f.rule === rule).map(f => f.line)
  assert.deepEqual(lines('css/raw-font-size'), [6, 10])
  assert.deepEqual(lines('css/raw-spacing'), [7, 10])
})
