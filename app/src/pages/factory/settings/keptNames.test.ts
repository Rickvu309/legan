import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import type { FactoryPhase, Project } from '../../../../../shared/index.ts'

type Field = { [prop: string]: unknown; value?: string; onChange?: (event: object) => void; onBlur: () => void; onKeyDown: (event: object) => void; ref?: { current: unknown } }
type Effect = { deps: readonly unknown[] | undefined; stop: (() => void) | undefined }

const page = { connected: true, reviews: [] as string[][], fields: {} as Record<string, Field>, toasts: [] as { said: string; undo?: () => void }[] }
Object.assign(globalThis, { settingsPage: page })
let cells: unknown[] = []
let at = 0
let due: (() => void)[] = []

const cell = (first: unknown): number => {
  const i = at++
  if (!(i in cells)) cells[i] = typeof first === 'function' ? (first as () => unknown)() : first
  return i
}
const changed = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) => !a || !b || a.some((one, i) => !Object.is(one, b[i]))
const effect = (run: () => (() => void) | undefined, deps?: readonly unknown[]) => {
  const own = cells[cell(() => ({ deps: undefined, stop: undefined }))] as Effect
  if (!changed(own.deps, deps)) return
  due.push(() => {
    own.stop?.()
    own.deps = deps
    own.stop = run() ?? undefined
  })
}
Object.assign(createRequire(import.meta.url)('react') as object, {
  useState: (first: unknown) => {
    const i = cell(first)
    return [cells[i], (next: unknown) => { cells[i] = typeof next === 'function' ? (next as (now: unknown) => unknown)(cells[i]) : next }]
  },
  useRef: (first: unknown) => cells[cell(() => ({ current: first }))],
  useEffect: effect,
  useLayoutEffect: effect,
  useId: () => 'id',
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
})

const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { transformWithOxc } = await import('vite')

const OWN: Record<string, string> = {
  Input: 'props => { const page = globalThis.settingsPage; page.fields[props["aria-label"] ?? page.label] = props; if (props.ref && !props.ref.current) props.ref.current = { value: props.defaultValue, focus() {}, select() {} }; return null }',
  SettingsRow: 'props => { globalThis.settingsPage.label = props.label; return props.children }',
  toast: '(said, more) => { globalThis.settingsPage.toasts.push({ said, undo: more?.onAction }) }',
  usePopover: '() => ({})',
}
const written = new Map<string, string>()
const standIns = new Map<string, string>()
const keptField = new URL('../../../lib/keptField/keptField.ts', import.meta.url)
standIns.set(`${keptField.href} ../remote/index.ts`, 'export const remote = () => globalThis.settingsPage.connected ? ({ reviewField: (...args) => { globalThis.settingsPage.reviews.push(args); return true } }) : null')
for (const name of ['../phases/PhaseFields.tsx', './PhaseRow.tsx', './General.tsx']) {
  const url = new URL(name, import.meta.url)
  const source = readFileSync(url, 'utf8')
  written.set(url.href, (await transformWithOxc(source, url.pathname, { jsx: { runtime: 'automatic', development: false } })).code)
  for (const [, names, from] of source.matchAll(/^import (?:\{([^}]+)\} from )?'(\.[^']+)'/gm)) {
    if (!/\.tsx$|\.css$|design-system\/index\.ts$/.test(from!)) continue
    const values = (names ?? '').split(',').map(one => one.trim()).filter(one => one && !one.startsWith('type '))
    standIns.set(`${url.href} ${from}`, values.map(one => `export const ${one} = ${OWN[one] ?? '(props => props?.children ?? null)'}`).join('\n'))
  }
}
registerHooks({
  resolve: (specifier, context, nextResolve) => standIns.has(`${context.parentURL} ${specifier}`) ? { url: `stand-in:${context.parentURL} ${specifier}`, shortCircuit: true } : nextResolve(specifier, context),
  load(url, context, nextLoad) {
    const source = written.get(url) ?? standIns.get(decodeURI(url.replace(/^stand-in:/, '')))
    return source === undefined ? nextLoad(url, context) : { format: 'module', shortCircuit: true, source }
  },
})
const { getState, patch, update } = await import('../../../lib/store.ts')
const { nameTaken } = await import('./phases.ts')
const { PhaseName } = await import('../phases/PhaseFields.tsx')
const { PhaseRow } = await import('./PhaseRow.tsx')
const { General } = await import('./General.tsx')

const phases = () => getState().factoryPhases as FactoryPhase[]
const project = () => getState().projects.find(one => one.id === 'p') as Project
const rename = (name: string) => {
  if (nameTaken(phases(), 'one', name)) return 'taken'
  patch('factoryPhases', 'one', { name })
  return null
}
const PLACES = {
  popover: { label: 'Name of Build', draw: () => createElement(PhaseName, { phase: phases()[0]!, phases: phases() }) },
  row: { label: 'Phase name', draw: () => createElement(PhaseRow, { phase: phases()[0]!, today: '2026-12-29', editing: true, onEditing: () => {}, onRename: rename, onDate: () => {}, onArchive: () => {}, onRestore: () => {} }) },
  name: { label: 'Project name', draw: () => createElement(General, { project: project() }) },
  summary: { label: 'Summary', draw: () => createElement(General, { project: project() }) },
}
type Place = keyof typeof PLACES
const ALL = Object.keys(PLACES) as Place[]

function render(place: Place): Field {
  at = 0
  page.fields = {}
  renderToStaticMarkup(PLACES[place].draw())
  for (const run of due.splice(0)) run()
  if (at && place !== 'row') {
    at = 0
    renderToStaticMarkup(PLACES[place].draw())
    due = []
  }
  return page.fields[place === 'popover' ? `Name of ${phases()[0]!.name}` : PLACES[place].label]!
}
const shown = (place: Place) => {
  const field = render(place)
  return field.value ?? (field.ref!.current as { value: string }).value
}
const type = (place: Place, text: string) => {
  const field = render(place)
  const box = field.ref?.current as { value: string } | undefined
  if (box) box.value = text
  field.onChange?.({ target: { value: text }, currentTarget: { value: text } })
}
const key = (place: Place, name: string) => render(place).onKeyDown({ key: name, nativeEvent: {}, preventDefault() {}, stopPropagation() {} })
const leave = (place: Place) => {
  render(place).onBlur()
  render(place)
}
const reload = () => { cells = [] }
const close = () => {
  for (const one of cells) (one as Effect | null)?.stop?.()
  cells = []
}
const saved = (place: Place) => place === 'summary' ? project().summary : place === 'name' ? project().name : phases()[0]!.name
const setSaved = (place: Place, text: string) => place === 'summary' || place === 'name' ? patch('projects', 'p', { [place]: text }) : patch('factoryPhases', 'one', { name: text })
const drafts = () => getState().composerDrafts

beforeEach(() => {
  cells = []
  page.toasts = []
  page.connected = true
  page.reviews = []
  update({
    composerDrafts: {},
    settings: { preferences: { weekStart: 'Monday' } } as never,
    projects: [{ id: 'p', name: 'Build', summary: 'Build' } as unknown as Project],
    factoryPhases: [{ id: 'one', project: 'p', name: 'Build', start: null, end: null, order: 1 }, { id: 'two', project: 'p', name: 'Launch', start: null, end: null, order: 2 }],
  })
})

test('a name or summary typed in a field that was not left is there again after the page fails, and is saved on leaving', () => {
  for (const place of ALL) {
    reload()
    type(place, 'Ship')
    assert.equal(saved(place), 'Build', `${place}: nothing is sent while typing`)
    reload()
    assert.equal(shown(place), 'Ship', place)
    leave(place)
    assert.deepEqual([saved(place), drafts()], ['Ship', {}], place)
    setSaved(place, 'Build')
  }
})

test('kept text does not come back over a name that was changed meanwhile, and is not thrown away', () => {
  page.connected = false
  for (const place of ALL) {
    type(place, 'Ship')
    reload()
    setSaved(place, 'Theirs')
    assert.equal(shown(place), 'Theirs', place)
    leave(place)
    assert.deepEqual([saved(place), Object.values(drafts()).some(text => text.includes('Ship'))], ['Theirs', true], place)
    update({ composerDrafts: {} })
    setSaved(place, 'Build')
    reload()
  }
})

test('a change from somebody else does not replace what a person is typing', () => {
  for (const place of ALL) {
    type(place, 'Ship')
    setSaved(place, 'Theirs')
    assert.equal(shown(place), 'Ship', place)
    reload()
    update({ composerDrafts: {} })
    setSaved(place, 'Build')
  }
})

test('Escape, an empty name and the old name leave nothing behind', () => {
  for (const place of ALL) {
    for (const end of [() => key(place, 'Escape'), () => { type(place, 'Build'); leave(place) }, ...(place === 'summary' ? [] : [() => { type(place, ' '); leave(place) }])]) {
      type(place, 'Ship')
      end()
      assert.deepEqual([saved(place), drafts()], ['Build', {}], place)
      reload()
    }
  }
})

test('a name that is taken stays while the field is open, and is gone with the field', () => {
  type('popover', 'Launch')
  leave('popover')
  assert.equal(shown('popover'), 'Launch')
  close()
  assert.deepEqual([page.toasts.map(one => one.said), saved('popover'), shown('popover'), drafts()], [['“Launch” is taken. Not renamed.'], 'Build', 'Build', {}])
  reload()
  type('row', 'Launch')
  key('row', 'Enter')
  assert.equal(shown('row'), 'Launch')
  leave('row')
  assert.deepEqual([saved('row'), drafts()], ['Build', {}])
})

test('one Undo after a project is renamed brings the old name back', () => {
  type('name', 'Sh')
  type('name', 'Ship')
  leave('name')
  assert.deepEqual([page.toasts.length, saved('name')], [1, 'Ship'])
  page.toasts[0]!.undo!()
  assert.deepEqual([saved('name'), shown('name'), drafts()], ['Build', 'Build', {}])
})

for (const place of ALL) {
  for (const again of [false, true]) test(`${place}: leaving an edit after another rename offers both values${again ? ' after a reload' : ''}`, () => {
    type(place, 'Ship')
    setSaved(place, 'Theirs')
    if (again) reload()
    assert.equal(shown(place), again ? 'Theirs' : 'Ship')
    leave(place)
    const target = place === 'name' || place === 'summary' ? ['projects', 'p', place] : ['factoryPhases', 'one', 'name']
    assert.equal(saved(place), 'Theirs')
    assert.deepEqual(page.reviews, [[...target, 'Build', 'Ship']])
    assert.deepEqual(drafts(), {})
  })

  test(`${place}: identical edits and returning to the original value need no review`, () => {
    type(place, 'Ship')
    setSaved(place, 'Ship')
    leave(place)
    reload()
    type(place, 'Other')
    setSaved(place, 'Theirs')
    type(place, 'Ship')
    leave(place)
    assert.equal(saved(place), 'Theirs')
    assert.deepEqual([page.reviews, page.toasts, drafts()], [[], [], {}])
  })
}

for (const place of ['name', 'summary'] as const) test(`Undo leaves a newer project ${place} in place`, () => {
  type(place, 'Ship')
  leave(place)
  setSaved(place, 'Theirs')
  page.toasts[0]!.undo!()
  assert.equal(saved(place), 'Theirs')
  assert.equal(page.toasts[1]?.said, 'The text changed since. Nothing was replaced.')
})

test('an untouched phase row shows a rename before the next edit', () => {
  render('row')
  setSaved('row', 'Theirs')
  const seen = shown('row')
  type('row', 'Ship')
  leave('row')
  assert.deepEqual([seen, saved('row'), page.reviews], ['Theirs', 'Ship', []])
})

test('typing back to the original phase name shows a rename before typing on', () => {
  type('row', 'Builds')
  setSaved('row', 'Theirs')
  type('row', 'Build')
  const seen = shown('row')
  type('row', 'Build it')
  leave('row')
  assert.deepEqual([seen, saved('row'), page.reviews], ['Theirs', 'Build it', []])
})

test('a draft hidden after reload shows again when the saved phase name returns to its base', () => {
  type('row', 'Ship')
  setSaved('row', 'Theirs')
  reload()
  assert.equal(shown('row'), 'Theirs')
  setSaved('row', 'Build')
  assert.equal(shown('row'), 'Ship')
  key('row', 'Enter')
  assert.deepEqual([saved('row'), page.reviews, drafts()], ['Ship', [], {}])
})

const reviewOf = (place: Place, base: string, mine: string) => [...(place === 'name' || place === 'summary' ? ['projects', 'p', place] : ['factoryPhases', 'one', 'name']), base, mine]
const hide = (place: Place, text = 'Ship') => {
  type(place, text)
  setSaved(place, 'Theirs')
  reload()
}
const keeps = (text: string) => Object.values(drafts()).some(one => one.includes(text))

for (const place of ALL) {
  test(`${place}: Escape keeps a hidden draft`, () => {
    hide(place)
    key(place, 'Escape')
    assert.deepEqual([saved(place), keeps('Ship')], ['Theirs', true])
    reload()
    leave(place)
    assert.deepEqual([page.reviews, drafts()], [[reviewOf(place, 'Build', 'Ship')], {}])
  })

  test(`${place}: typing anew asks once about a hidden draft and saves the new text`, () => {
    hide(place)
    for (const text of ['N', 'Ne', 'New']) type(place, text)
    assert.equal(shown(place), 'New')
    leave(place)
    assert.deepEqual([page.reviews, saved(place), drafts()], [[reviewOf(place, 'Build', 'Ship')], 'New', {}])
  })

  test(`${place}: typing anew keeps a hidden draft while nothing can be asked`, () => {
    page.connected = false
    hide(place)
    type(place, 'New')
    assert.deepEqual([shown(place), keeps('Ship')], ['New', true])
    reload()
    assert.deepEqual([shown(place), keeps('Ship')], ['New', true])
    leave(place)
    assert.deepEqual([saved(place), keeps('Ship')], ['New', true])
    reload()
    page.connected = true
    leave(place)
    assert.deepEqual([page.reviews, saved(place), drafts()], [[reviewOf(place, 'Build', 'Ship')], 'New', {}])
  })

  test(`${place}: Escape takes back only the new text while nothing can be asked`, () => {
    page.connected = false
    hide(place)
    type(place, 'New')
    key(place, 'Escape')
    assert.deepEqual([saved(place), keeps('New'), keeps('Ship')], ['Theirs', false, true])
  })
}

test('a hidden draft stays when the new name is taken and the field goes', () => {
  page.connected = false
  hide('popover')
  type('popover', 'Launch')
  leave('popover')
  close()
  assert.deepEqual([saved('popover'), keeps('Launch'), keeps('Ship'), page.toasts.map(one => one.said)], ['Theirs', false, true, ['“Launch” is taken. Not renamed.']])
})
