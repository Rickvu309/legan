import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { transformWithOxc } from 'vite'
import { demo } from '../../data/demo.ts'
import { seed } from '../../data/seed.ts'
import type { IssueTemplate } from '../../../../shared/index.ts'
import { getState, update, type AppState } from '../../lib/store.ts'
import type { Draft } from './issueDrafts.ts'

type Notice = { message: string; onAction(): void; onShow?(): () => void; end(): void; open: boolean }
type Element = { type: unknown; props: Record<string, unknown> }
type Effect = { deps: unknown[]; end?: (() => void) | void }

const form = new URL('./NewIssue.tsx', import.meta.url)
const { code } = await transformWithOxc(readFileSync(form, 'utf8'), form.pathname, { jsx: { runtime: 'automatic', development: false } })
const page = { slots: [] as unknown[], at: 0, later: [] as (() => void)[], notices: [] as Notice[], shown: null as (() => Element) | null }
const changed = (before: unknown[] | undefined, after: unknown[] | undefined) => !before || !after || after.some((value, i) => value !== before[i])
const effect = (run: () => (() => void) | void, deps: unknown[]) => {
  const i = page.at++
  page.later.push(() => {
    const last = page.slots[i] as Effect | undefined
    if (last && !changed(last.deps, deps)) return
    last?.end?.()
    page.slots[i] = { deps, end: run() }
  })
}
const react = {
  useState(first: unknown) {
    const i = page.at++
    if (!(i in page.slots)) page.slots[i] = typeof first === 'function' ? first() : first
    return [page.slots[i], (next: unknown) => { page.slots[i] = typeof next === 'function' ? next(page.slots[i]) : next }]
  },
  useRef(current: unknown) {
    const i = page.at++
    return page.slots[i] ??= { current }
  },
  useMemo(make: () => unknown, deps: unknown[]) {
    const i = page.at++
    const last = page.slots[i] as { deps: unknown[]; value: unknown } | undefined
    if (last && !changed(last.deps, deps)) return last.value
    const value = make()
    page.slots[i] = { deps, value }
    return value
  },
}
const notify = (message: string, { onAction = () => {}, onShow, replaceKey }: { onAction?: () => void; onShow?: () => () => void; replaceKey?: string } = {}) => {
  const notice = { message, onAction, open: true, replaceKey, end: () => { if (notice.open) { notice.open = false; ended?.() } } }
  for (const other of page.notices as (Notice & { replaceKey?: string })[]) if (replaceKey && other.replaceKey === replaceKey) other.end()
  page.notices.push(notice)
  const ended = onShow?.()
  return notice.end
}
Object.assign(globalThis, { newIssue: { ...react, effect, notify, open: (render: (close: () => void) => Element) => { page.shown = () => render(() => {}) } } })
const real = (path: string) => new URL(path, form).href
const standIns = new Map([
  ['react', 'export const { useState, useRef, useMemo, effect: useEffect, effect: useLayoutEffect } = globalThis.newIssue'],
  ['../../design-system/index.ts', `export const { notify: toast, open: openDialog } = globalThis.newIssue, confirmDialog = async ({ onConfirm }) => onConfirm(), LABEL_COLORS = [], STATUSES = [], PRIORITIES = [], useCut = () => []
    ${['Button', 'Inline', 'Tabs', 'Input', 'Textarea', 'Dialog', 'Field', 'Menu', 'Tooltip', 'Text', 'Icon', 'Avatar', 'LeganLogo', 'StatusIcon', 'PriorityIcon', 'IconButton', 'SplitButton'].map(name => `export const ${name} = '${name}'`).join('\n')}
    export { sendsMessage, typesByTouch } from '${real('../../design-system/hooks/sendKey.ts')}'`],
  ['../../lib/store.ts', `export * from '${real('../../lib/store.ts')}'\nimport { getState } from '${real('../../lib/store.ts')}'\nexport const useStore = select => select(getState())`],
  ['../../lib/uploads/keptUploads.ts', 'export const useKeptUploads = () => ({ files: [], ready: [], uploading: false, moveTo() {}, clear() {} })'],
  ['./OfficeInputs.tsx', 'export const FileChip = "FileChip", OfficeInputs = "OfficeInputs", toolItems = () => [], useOffice = (draft, keep) => ({ keep, tool: null, uploads: { ready: [], uploading: false }, check: () => true })'],
  ['./menus.tsx', ['StatusMenu', 'PriorityMenu', 'AssigneeMenu', 'LabelsMenu', 'ProjectMenu', 'DueDateMenu'].map(name => `export const ${name} = '${name}'`).join('\n')],
  ['./lib.ts', `export * from '${real('./lib.ts')}'\nexport const useDraft = () => ['', () => {}]`],
  ['./linkWords.ts', 'export const useMissingDocument = () => ""'],
  ['./useSplitPaste.ts', 'export const useSplitPaste = () => ({})'],
  ['./icons.ts', ''],
  ['./issue.css', ''],
])
const drawn = new Set([form.href, real('./useReplaced.ts'), real('./lib.ts')])
registerHooks({
  resolve(specifier, context, next) {
    return standIns.has(specifier) && drawn.has(context.parentURL ?? '') ? { url: 'stand-in:' + specifier, shortCircuit: true } : next(specifier, context)
  },
  load(url, context, next) {
    const source = url === form.href ? code : standIns.get(url.replace(/^stand-in:/, ''))
    return source === undefined ? next(url, context) : { format: 'module', source, shortCircuit: true }
  },
})
const { openNewIssue } = await import('./NewIssue.tsx')

const all = (node: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap(all)
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const element = node as Element
  return [element, ...all(element.props['children'])]
}
function draw() {
  for (;;) {
    page.at = 0
    page.later = []
    const before = [...page.slots]
    const { type, props } = page.shown!()
    const tree = all((type as (props: object) => unknown)(props))
    for (const run of page.later) run()
    if (page.slots.every((slot, i) => i < before.length && (slot === before[i] || (slot as Effect | undefined)?.deps))) return tree
  }
}
type Form = { d: Draft; office: { keep(change: (tool: Draft['tool']) => Draft['tool']): void }; set(field: string, value: unknown): void; create(build: boolean): void; openAt(kind: string): void }
const fields = () => draw().find(({ props }) => props['f'])!.props['f'] as Form
const written = () => { const { title, description, team } = fields().d; return [title, description, team] }
function type(own: { title?: string; description?: string }) {
  for (const [field, value] of Object.entries(own)) fields().set(field, value)
  draw()
}
function choose(id: string) {
  fields().openAt('tpl')
  const menu = draw().find(({ type, props }) => type === 'Menu' && props['label'] === 'Templates')!
  ;(menu.props['items'] as { id?: string; onSelect?(): void }[]).find(item => item.id === id)!.onSelect!()
  draw()
}
function clear() {
  const more = draw().find(({ props }) => props['label'] === 'More options')!
  ;(more.props['onClick'] as (e: object) => void)({ currentTarget: {} })
  const menu = draw().find(({ type, props }) => type === 'Menu' && !props['label'])!
  ;(menu.props['items'] as { id: string; onSelect(): void }[]).find(item => item.id === 'clear')!.onSelect()
}
const template = (id: string, own: Partial<IssueTemplate>): IssueTemplate => ({ id, type: 'issue', name: id, subject: '', body: '', owner: 'mv', updated: 'Dec 2', ...own })
function begin() {
  page.slots = []
  page.notices = []
  openNewIssue({ team: 'mkt' })
  draw()
}
function open() {
  update({ ...seed(), ...demo.seeded.data(), connections: [], settings: { agent: { enabled: true, assigners: 'Everyone', teams: ['mkt', 'cl'] }, preferences: { names: 'Full name' } } as unknown as AppState['settings'], issueDrafts: {}, templates: [template('request', { subject: 'Client request: {{deliverable}}', body: 'Context:', team: 'cl' }), template('brief', { subject: 'Brief', body: 'Question:' })] })
  leave()
  begin()
}
function leave() {
  for (const slot of page.slots) (slot as Effect | undefined)?.end?.()
}
function reload() {
  const kept = structuredClone(getState().issueDrafts)
  leave()
  page.notices = []
  update({ issueDrafts: kept })
  begin()
}
const undo = () => { const notice = page.notices.findLast(one => one.open)!; notice.onAction(); notice.end() }
const OWN = { title: 'Order cups', description: 'Forty, blue' }

test('Undo brings back the title, the description and the team a template replaced', () => {
  open()
  type(OWN)
  choose('request')
  assert.deepEqual(written(), ['Client request', 'Context:', 'cl'])
  assert.deepEqual(page.notices.map(notice => notice.message), ['Your text was replaced'])
  undo()
  assert.deepEqual(written(), ['Order cups', 'Forty, blue', 'mkt'])
})

test('a reload while Undo is offered opens the form with my own text', () => {
  open()
  type(OWN)
  choose('request')
  reload()
  assert.deepEqual(written(), ['Order cups', 'Forty, blue', 'mkt'])
})

test('once the notice is gone the draft keeps my own text until I change something in the form', () => {
  for (const [more, kept] of [[{}, ['Order cups', 'Forty, blue', 'mkt']], [{ description: 'Question: how many' }, ['Brief', 'Question: how many', 'mkt']]] as const) {
    open()
    type(OWN)
    choose('brief')
    page.notices.at(-1)!.end()
    assert.deepEqual(written(), ['Brief', 'Question:', 'mkt'])
    type(more)
    reload()
    assert.deepEqual(written(), kept)
  }
})

test('a template chosen after the notice is gone offers my own text again', () => {
  open()
  type(OWN)
  choose('brief')
  page.notices.at(-1)!.end()
  choose('request')
  undo()
  assert.deepEqual(written(), ['Order cups', 'Forty, blue', 'mkt'])
})

const waiting = (id: string, title: string) => ({ team: id, status: 'backlog', priority: 'none', assignee: null, labels: [], project: null, due: null, parent: null, title, description: 'About the lease', delegate: false, links: [], subs: [] }) satisfies Draft

test('a draft that waits in the team of the template stays there', () => {
  for (const mine of [{}, OWN]) {
    open()
    update({ issueDrafts: { cl: waiting('cl', 'Call Mai') } })
    type(mine)
    choose('request')
    page.notices.at(-1)?.end()
    type({ description: 'Context: the fair' })
    assert.deepEqual(Object.values(getState().issueDrafts ?? {}).map(({ title, description }) => [title, description]).sort(), [['Call Mai', 'About the lease'], ['Client request', 'Context: the fair']])
  }
})

test('nothing is stored when the notice ends, so what another tab kept later stays', () => {
  for (const closed of [true, false]) {
    open()
    type(OWN)
    choose('brief')
    if (closed) leave()
    const stored = getState().issueDrafts!['mkt']
    page.notices.at(-1)!.end()
    if (!closed) draw()
    assert.equal(getState().issueDrafts!['mkt'], stored, closed ? 'closed' : 'open')
  }
})

test('a file of the discarded tool that still uploads after the notice is gone leaves the kept draft alone', () => {
  open()
  type(OWN)
  choose('brief')
  page.notices.at(-1)!.end()
  fields().office.keep(tool => tool && { ...tool, files: [] })
  draw()
  reload()
  assert.deepEqual(written(), ['Order cups', 'Forty, blue', 'mkt'])
})

test('Undo puts only words into the description, not what was chosen or counted in a tool', () => {
  open()
  fields().set('tool', inputs('From: Mai'))
  draw()
  choose('brief')
  fields().set('tool', { id: 'proposal', values: { thread: 'From: Minh', template: 'tpl-7', report: 'doc-3', slides: '12', notes: 'Two workshops' }, files: [] })
  draw()
  undo()
  assert.equal(fields().d.description, 'From: Minh\n\nTwo workshops')
})

const inputs = (thread: string, id = 'client-memo') => ({ id, values: { thread }, files: [] })

test('Undo brings back what I gave a tool, and keeps what I typed into a tool on the template', () => {
  for (const [value, description] of [['Question:', ''], ['Question: how many', 'Question: how many']] as const) {
    open()
    fields().set('tool', inputs('From: Mai'))
    draw()
    choose('brief')
    assert.equal(page.notices.at(-1)!.message, 'Inputs discarded')
    fields().set('tool', inputs(value))
    draw()
    undo()
    const { d } = fields()
    assert.deepEqual([d.tool, d.description], [inputs('From: Mai'), description])
  }
})

test('labels, a sub-issue and a link stay, and ask for no notice on an empty form', () => {
  for (const mine of [{}, OWN]) {
    open()
    type(mine)
    fields().set('labels', ['l1'])
    fields().set('subs', ['Ask Mai'])
    fields().set('links', ['doc-1'])
    draw()
    choose('request')
    if (mine === OWN) undo()
    assert.equal(page.notices.length, mine === OWN ? 1 : 0)
    const { labels, subs, links } = fields().d
    assert.deepEqual([labels, subs, links], [['l1'], ['Ask Mai'], ['doc-1']])
  }
})

test('Undo after closing the form keeps my own text for the next time', () => {
  open()
  type(OWN)
  choose('request')
  leave()
  undo()
  begin()
  assert.deepEqual(written(), ['Order cups', 'Forty, blue', 'mkt'])
})

test('what I type into the template stays too, after Undo and after a reload', () => {
  for (const back of [undo, reload]) {
    open()
    type(OWN)
    choose('request')
    type({ title: 'Client request for cups', description: 'Context: the fair' })
    back()
    assert.deepEqual(written(), ['Order cups', 'Forty, blue\n\nClient request for cups\n\nContext: the fair', 'mkt'], back.name)
  }
})

test('a second template keeps Undo on my own text, and one template over another needs no notice', () => {
  open()
  type(OWN)
  choose('request')
  choose('brief')
  assert.equal(page.notices.filter(notice => notice.open).length, 1)
  undo()
  assert.deepEqual(written(), ['Order cups', 'Forty, blue', 'mkt'])
  open()
  choose('request')
  choose('brief')
  assert.deepEqual([written(), page.notices], [['Brief', 'Question:', 'cl'], []])
})

test('clearing the form or creating the issue ends Undo, and the old text does not come back', () => {
  for (const finish of [clear, () => fields().create(false)]) {
    open()
    type(OWN)
    choose('request')
    finish()
    if (finish === clear) draw()
    assert.deepEqual(page.notices.filter(notice => notice.open && notice.message === 'Your text was replaced'), [])
    reload()
    assert.deepEqual(written().slice(0, 2), ['', ''])
  }
})
