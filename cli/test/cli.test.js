import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkout, fails, failsAsync, json, jsonAsync, repo, run, runAsync } from './checkout.js'
import { failsHere, jsonHere, runHere } from './here.js'
import { createParser, findProductUsages } from '../introspect.js'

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

test('CLI errors stay a single JSON line when Nx forces colors in a plain terminal', async t => {
  for (const key of ['NO_COLOR', 'FORCE_COLOR']) {
    const before = process.env[key]
    t.after(() => {
      if (before === undefined) delete process.env[key]
      else process.env[key] = before
    })
    process.env[key] = '1'
  }
  for (const call of [run, runAsync]) {
    const { status, stdout, stderr } = await call(repo, 'creat', '--json')
    assert.equal(status, 1)
    assert.equal(stdout, '')
    assert.equal(stderr, JSON.stringify({ error: 'Unknown command "creat". See legan-ds --help.' }) + '\n')
    assert.equal(process.env.FORCE_COLOR, '1')
  }
})

test('discovers every public export, CSS utilities, intents and rich show metadata', async () => {
  const cwd = join(repo, 'app/src/pages')
  const fors = ['kanban', 'modal', 'bulk', 'inspector', 'hotkey', 'loading', 'confirm delete', 'more menu', 'detail page inspector']
  const shown = ['DetailView', 'ActionMenu', 'ConfirmDialog', 'Button', 'AvatarStack', 'useHotkey', '.type-title']
  const [allParts] = await Promise.all([
    jsonAsync(cwd, 'list'),
    failsAsync(cwd, /Unknown part/, 'show', 'MissingPart'),
  ])
  const templates = await jsonHere(cwd, 'list', '--layer', 'Templates')
  const hooks = await jsonHere(cwd, 'list', '--layer', 'hooks')
  const utilities = await jsonHere(cwd, 'list', '--layer', 'utilities')
  const listed = {}
  for (const intent of fors) listed[intent] = await jsonHere(cwd, 'list', '--for', intent)
  const part = {}
  for (const name of shown) part[name] = await jsonHere(cwd, 'show', name)
  const props = await runHere(cwd, 'show', 'Button', '--props')
  const usages = await runHere(cwd, 'show', 'Button', '--usages')
  const source = await runHere(cwd, 'show', 'Button', '--source')
  const avatarCode = await runHere(cwd, 'show', 'AvatarStack', '--code')
  for (const result of [props, usages, source, avatarCode]) assert.equal(result.status, 0, result.stderr)
  await failsHere(cwd, /--layer/, 'list', '--layer', 'invalid')

  assert.ok(templates.some(part => part.exports.includes('Collection')))
  for (const [layer, list] of [['Templates', templates], ['Hooks', hooks], ['Utilities', utilities]]) {
    assert.deepEqual(list, allParts.filter(part => part.layer === layer))
  }
  for (const name of shown.filter(name => !name.startsWith('.'))) {
    assert.equal(part[name].description, allParts.find(p => p.exports.includes(name)).fullDescription, name)
  }

  const indexed = new Set(allParts.flatMap(p => p.exports))
  const { inspectModule } = await import(join(repo, 'app/scripts/atomic-design.mjs'))
  const entry = inspectModule(readFileSync(join(repo, 'app/src/design-system/index.ts'), 'utf8'), 'index.ts')
  const publicExports = entry.reexports.flatMap(r => r.names)
  for (const name of publicExports) {
    assert.ok(indexed.has(name), `Missing public export ${name} from legan-ds list`)
  }
  for (const cls of ['.type-title', '.type-reading', '.type-section', '.type-caption', '.type-id', '.spacer', '.sr-only', '.halo']) {
    assert.ok(indexed.has(cls), `Missing CSS utility ${cls} from legan-ds list`)
  }

  assert.ok(hooks.some(p => p.exports.includes('useHotkey')))
  assert.ok(utilities.some(p => p.exports.includes('DesignSystemProvider')))
  assert.ok(listed.kanban.some(p => p.exports.includes('Board')))
  assert.ok(listed.modal.some(p => p.exports.includes('FormDialog')))
  assert.ok(listed.bulk.some(p => p.exports.includes('SelectionBar')))
  assert.ok(listed.inspector.some(p => p.exports.includes('PropertyList')))
  assert.ok(listed.hotkey.some(p => p.exports.includes('useHotkey')))
  assert.ok(listed.loading.some(p => p.exports.includes('Skeleton')))
  assert.ok(listed['confirm delete'][0].exports.includes('confirmDialog'))
  assert.ok(listed['more menu'][0].exports.includes('ActionMenu'))
  assert.ok(listed['detail page inspector'][0].exports.includes('DetailView'))
  for (const name of ['DetailView', 'ActionMenu', 'ConfirmDialog']) {
    assert.ok(part[name].description.length > 0 && part[name].stories.includes('Playground'), name + ' needs a description and a Playground')
  }

  const button = part.Button
  assert.equal(button.importLine, "import { Button } from '../../design-system'")
  assert.ok(button.description.length > 0)
  assert.ok(button.props.some(p => p.name === 'kind' && p.default === '"secondary"' && p.options?.includes('primary')))
  assert.ok(button.stories.includes('Playground') && button.stories.includes('Primary'))
  assert.ok(button.uses.length > 0 && button.usedBy.length > 0)
  assert.ok(button.usages.length > 0 && button.usages[0].file.startsWith('src/pages/'))
  assert.match(props.stdout, /kind/)
  assert.match(usages.stdout, /src\/pages\//)
  assert.match(source.stdout, /export const Button/)

  const avatar = part.AvatarStack
  assert.ok(avatar.exports.includes('Avatar'))
  assert.match(avatar.docs, /^https:\/\/design\.legan\.app\/\?path=\/docs\/.+--docs$/)
  assert.match(avatar.code, /from '\.\.\/\.\.\/design-system'/)
  assert.equal(avatarCode.stdout.trim(), avatar.code)

  const hotkey = part.useHotkey
  assert.equal(hotkey.layer, 'Hooks')
  assert.ok(hotkey.source.includes('useHotkey'))

  assert.equal(part['.type-title'].layer, 'Utilities')
})

test('reads semantic tokens with reverse value lookup, semantic icons and routes', async () => {
  const roles = json(repo, 'tokens', 'accent')
  const accent = roles.find(token => token.name === '--accent')
  assert.ok(accent.light && accent.dark && accent.category === 'accent' && accent.role)
  assert.ok((await jsonHere(repo, 'tokens', 'text')).some(token => token.name === '--text-sm' && token.value === '13px'))
  assert.ok((await jsonHere(repo, 'tokens', '13px')).some(token => token.name === '--text-sm'))
  const fortyFour = await jsonHere(repo, 'tokens', '44px')
  assert.ok(fortyFour.some(token => token.name === '--space-11' && token.value === '44px'))
  assert.ok(fortyFour.some(token => token.name === '--row-height' && token.resolved === '44px'))
  assert.ok((await jsonHere(repo, 'tokens', '#0E4A2E')).some(token => token.name === '--accent'))
  const radii = await jsonHere(repo, 'tokens', '--category', 'radius')
  assert.ok(radii.length > 0 && radii.every(token => token.category === 'radius'))
  const motion = await jsonHere(repo, 'tokens', '--category', 'motion')
  assert.ok(motion.length > 0 && motion.every(token => token.category === 'motion'))
  fails(repo, /--category/, 'tokens', '--category', 'bogus')

  assert.ok(json(repo, 'icons', 'BELL').some(icon => icon.name === 'bell'))
  assert.ok((await jsonHere(repo, 'icons', 'delete')).some(icon => icon.name === 'trash'))
  assert.ok((await jsonHere(repo, 'icons', 'add')).some(icon => icon.name === 'plus'))
  const editIcons = (await jsonHere(repo, 'icons', 'edit')).map(i => i.name)
  assert.ok(editIcons.includes('pencil') && editIcons.includes('compose'))
  assert.ok((await jsonHere(repo, 'icons', 'settings')).some(icon => icon.name === 'railSettings'))
  assert.ok((await jsonHere(repo, 'icons', 'x')).some(icon => icon.name === 'close'))
  assert.ok((await jsonHere(repo, 'icons', 'search')).some(icon => icon.name === 'search'))

  const routes = json(repo, 'routes')
  assert.ok(routes.some(r => r.path === '/team/:id' && r.area === 'org'))
  assert.ok(routes.some(r => r.path === '/issues' && r.area === 'issues-list'))
})

test('parity --check lists only that check, and an unknown check is refused', () => {
  const heights = json(repo, 'parity', '--check', 'height')
  assert.ok(heights.length > 3 && heights.every(r => r.check === 'height'))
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
  const entry = inspectModule(readFileSync(join(repo, 'app/src/design-system/index.ts'), 'utf8'), 'index.ts')
  const exported = new Set(entry.reexports.flatMap(r => r.names))
  for (const { name } of list) {
    const recipe = await jsonHere(repo, 'recipe', name)
    assert.ok(recipe.code && recipe.shortcuts.length > 0 && recipe.layoutRules.length > 0 && recipe.states.length > 0)
    for (const sym of recipe.imports) {
      assert.ok(exported.has(sym), `Recipe ${name} references unknown export ${sym}`)
    }
    assert.doesNotMatch(recipe.code, /[\u2014\u00b7]/u)
  }
  fails(repo, /Unknown recipe/, 'recipe', 'does-not-exist')
})

test('reads TypeScript parts and page entries: declared prop types, typed story meta and index.tsx routes', async t => {
  const { root, app, pages } = checkout(t)
  const logo = join(app, 'src/design-system/components/brand/LeganLogo/LeganLogo.tsx')
  writeFileSync(logo, readFileSync(logo, 'utf8').replace('  color?: string\n', '  color?: string\n  label: \'mark\' | \'word\'\n').replace('{ size = 18, color = \'var(--mark)\' }', '{ size = 18, color = \'var(--mark)\', label }'))
  const shown = await jsonHere(root, 'show', 'LeganLogo', '--props')
  const stack = (await jsonHere(root, 'show', 'Stack', '--props')).props
  assert.deepEqual(['gap', 'padding'].map(name => stack.find(p => p.name === name)?.type), ['SpaceStep', 'SpaceStep'])
  assert.equal(shown.title, 'Atoms/Brand/Legan logo')
  assert.ok(Array.isArray(shown.usages))
  const fields = run(root, 'show', 'LeganLogo', '--props', '--usages')
  assert.equal(fields.status, 0, fields.stderr)
  assert.match(fields.stdout, /label/)
  assert.doesNotMatch(fields.stdout, /src\/pages/)
  assert.deepEqual(shown.props.map(p => [p.name, p.type, p.required]), [['size', 'number', false], ['color', 'string', false], ['label', "'mark' | 'word'", true]])
  const route = json(root, 'routes').find(r => r.area === 'workspace')
  assert.equal(route.entry, 'index.tsx')
  renameSync(join(pages, 'workspace', 'index.tsx'), join(pages, 'workspace', 'index.jsx'))
  assert.equal(json(root, 'routes').some(r => r.area === 'workspace'), false)
})

test('the audit knows an icon that a second file spreads into icons, and reports a name nothing defines', async t => {
  const { root, app, pages } = checkout(t)
  const folder = join(app, 'src/design-system/icons')
  const shared = join(folder, 'icons.ts')
  const before = readFileSync(shared, 'utf8')
  const after = before.replace('export const icons = {', "import { movedIcons } from './moved-icons.ts'\n\nexport const icons = {\n  ...movedIcons,")
  assert.notEqual(after, before)
  writeFileSync(shared, after)
  writeFileSync(join(folder, 'moved-icons.ts'), `export const movedIcons = {\n  "movedGlyph": '<svg viewBox="0 0 14 14"><path d="M1 1h12"/></svg>',\n}\n`)
  writeFileSync(join(pages, 'AuditIcons.tsx'), `import { Icon } from '../design-system/index.ts'\n\nexport const AuditIcons = () => <><Icon name="movedGlyph" /><Icon name="nowhereGlyph" /></>\n`)
  const { stdout } = await runAsync(root, 'audit', 'app/src/pages/AuditIcons.tsx')
  assert.deepEqual([...stdout.matchAll(/Unknown icon "(\w+)"/g)].map(match => match[1]), ['nowhereGlyph'])
})

test('product examples stop at the requested import and keep aliases and escaped names', t => {
  const app = mkdtempSync(join(tmpdir(), 'legan-usages-'))
  t.after(() => rmSync(app, { recursive: true, force: true }))
  const pages = join(app, 'src/pages')
  mkdirSync(pages, { recursive: true })
  const parse = createParser(join(repo, 'app'))
  const parsed = []
  const track = (source, file) => {
    parsed.push(file)
    return parse(source, file)
  }
  for (const [file, code] of Object.entries({
    'a.ts': "import { Other } from '../design-system'",
    'b.ts': "import { Button as Go } from '../design-system'",
    'c.ts': "import { B\\u0075tton } from '../design-system/index.ts'",
    'd.ts': "import { Button } from '../design-system'",
  })) writeFileSync(join(pages, file), code)
  assert.deepEqual(findProductUsages(app, ['Button'], track, 2), [
    { file: 'src/pages/b.ts', line: 1, imports: ['Button'] },
    { file: 'src/pages/c.ts', line: 1, imports: ['Button'] },
  ])
  assert.deepEqual(parsed, [join(pages, 'b.ts'), join(pages, 'c.ts')])
  assert.deepEqual(findProductUsages(app, ['Button'], track, 0), [])
  assert.equal(parsed.length, 2)
})
