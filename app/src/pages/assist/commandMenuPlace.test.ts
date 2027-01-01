import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { getState, update } = await import('../../lib/store.ts')
const { getRoute, navigate } = await import('../../lib/router.ts')
const { STATUSES } = await import('../../design-system/index.ts')
const { CommandMenu: Palette } = await import('../../design-system/index.ts')
const { CommandMenu } = await import('./CommandMenu.tsx')
const { ProjectSearch } = await import('./ProjectSearch.tsx')

type Press = (event: object) => void
const issues = Array.from({ length: 800 }, (_, i): Issue => ({ id: `FIN-${i + 1}`, team: 'fin', title: `Đặt hàng: bàn ghế ${i + 1}`, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p' }))
const later = () => new Promise(resolve => setTimeout(resolve, 5))

function openMenu(page = drive(CommandMenu, { onClose() {} }, ['WorkspaceMenu', 'CommandMenu'])) {
  const all = () => [...items(page.shown())]
  const find = (role: string) => all().find(item => item.props?.['role'] === role)?.props ?? {}
  const options = () => all().filter(item => item.props?.['role'] === 'option')
  return {
    all, options,
    marked: () => options().flatMap((item, i) => item.props?.['aria-selected'] ? [i] : []),
    chosen: () => all().map(item => item.props?.['activeKey']).find(Boolean),
    type: (value: string) => { (find('combobox')['onChange'] as Press)({ target: { value } }); page.shown() },
    press: (key: string) => { (find('dialog')['onKeyDown'] as Press)({ key, nativeEvent: { isComposing: false }, preventDefault() {}, stopPropagation() {} }); page.shown() },
    point: (i: number) => { (options()[i]!.props!['onMouseMove'] as Press)({}); page.shown() },
  }
}

function menuOf(first: string[], fallback = false) {
  const ran: string[] = []
  let ids = first
  const menu = openMenu(drive(function Shown() {
    return Palette({
      inline: true, open: true, onClose() {},
      items: ids.map(id => ({ id: id.split(' ')[0]!, label: `Kế hoạch ${id}`, onSelect: () => { ran.push(id) } })),
      ...(fallback && { fallback: () => ({ label: 'No results', onSelect: () => { ran.push('Go to Search') } }) }),
    })
  }, {}))
  return { ...menu, ran, becomes: (next: string[]) => { ids = next } }
}

beforeEach(() => {
  navigate('/issues')
  emptyWorkspace()
  update({ issues })
})

test('Enter in the command menu opens the chosen issue also when another issue changes meanwhile', async () => {
  const menu = openMenu()
  menu.type('Open issue')
  menu.press('Enter')
  for (let i = 0; i < 11; i++) menu.press('ArrowDown')
  assert.equal(menu.chosen(), 'FIN-12')
  update(s => ({ issues: s.issues.map(i => i.id === 'FIN-700' ? { ...i, status: 'done' } : i) }))
  menu.press('Enter')
  await later()
  assert.equal(getRoute().path, '/issue/FIN-12')
})

test('Enter in the command menu sets the chosen status also when another issue changes meanwhile', async () => {
  const third = STATUSES[2]!.id
  const statusOf = (id: string) => getState().issues.find(i => i.id === id)?.status
  const choose = async (id: string, meanwhile: () => void) => {
    navigate('/issue/' + id)
    const menu = openMenu()
    menu.type('Change status')
    menu.press('Enter')
    menu.press('ArrowDown')
    menu.press('ArrowDown')
    meanwhile()
    menu.press('Enter')
    await later()
  }
  await choose('FIN-11', () => {})
  assert.equal(statusOf('FIN-11'), third)
  await choose('FIN-12', () => update(s => ({ issues: s.issues.map(i => i.id === 'FIN-700' ? { ...i, status: 'done' } : i) })))
  assert.equal(statusOf('FIN-12'), third)
})

test('the chosen row stays chosen when it moves to another place or its text changes', () => {
  const menu = menuOf(['a', 'b', 'c'])
  menu.press('ArrowDown')
  menu.becomes(['new', 'a', 'c', 'b ✓'])
  assert.deepEqual(menu.marked(), [3])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['b ✓'])
})

test('a row chosen with the pointer stays chosen, also the one that was marked already', () => {
  const menu = menuOf(['a', 'b', 'c'])
  menu.point(0)
  menu.becomes(['new', 'a', 'b', 'c'])
  assert.deepEqual(menu.marked(), [1])
  menu.point(3)
  menu.becomes(['c', 'a'])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['c'])
})

test('when the chosen row goes away, no row is marked and Enter does nothing until the person chooses again', () => {
  for (const [key, first] of [['ArrowDown', 'a'], ['ArrowUp', 'd']] as const) {
    const menu = menuOf(['a', 'b', 'c', 'd'])
    menu.press('ArrowDown')
    menu.becomes(['a', 'c', 'd'])
    assert.deepEqual(menu.marked(), [])
    menu.press('Enter')
    assert.deepEqual(menu.ran, [])
    menu.press(key)
    menu.press('Enter')
    assert.deepEqual(menu.ran, [first])
  }
  const menu = menuOf(['a', 'b', 'c'])
  menu.press('ArrowDown')
  menu.becomes(['a', 'c'])
  menu.type('Kế hoạch c')
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['c'])
})

test('when the chosen row was the last one, Enter does not go to Search until the person chooses it', () => {
  const menu = menuOf(['a', 'b'], true)
  menu.type('Kế hoạch b')
  menu.press('ArrowDown')
  menu.becomes(['a'])
  assert.deepEqual(menu.marked(), [])
  menu.press('Enter')
  assert.deepEqual(menu.ran, [])
  menu.press('ArrowDown')
  assert.deepEqual(menu.marked(), [0])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['Go to Search'])
})

test('of two rows with the same id only one is marked, and none when one of them goes away', () => {
  const menu = menuOf(['a', 'b one', 'b two', 'c'])
  menu.press('ArrowDown')
  menu.press('ArrowDown')
  assert.deepEqual(menu.marked(), [2])
  menu.becomes(['a', 'b two', 'c'])
  assert.deepEqual(menu.marked(), [])
  menu.press('Enter')
  assert.deepEqual(menu.ran, [])
})

test('with nothing chosen, the best match is marked also when it arrives late', () => {
  const menu = menuOf(['do'])
  menu.type('đo')
  assert.deepEqual(menu.marked(), [0])
  menu.becomes(['do', 'đo'])
  assert.deepEqual(menu.marked(), [1])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['đo'])
})

test('the chosen record in the search of a Factory project stays chosen while the kind changes', async () => {
  const record = (key: string, kind: string) => ({ id: key, key, kind, title: `Đặt hàng ${key}`, to: `/${key}`, icon: 'file', words: () => '', lines: () => [], when: () => '', project: 'p', place: 'Xưởng mới', done: false, lead: null, created: '2026-12-01', updated: '2026-12-01' })
  const found = { inside: true, project: 'p', results: null, recent: [], commands: [], shortcuts: [], records: [record('REQ-1', 'Requirement'), record('WO-1', 'Work order'), record('WO-2', 'Work order')] }
  const search = () => openMenu(drive(ProjectSearch, { found: found as unknown as Parameters<typeof ProjectSearch>[0]['found'], onClose() {} }, ['CommandMenu']))
  const pick = (menu: ReturnType<typeof search>, kind: string) => (menu.all().find(item => item.props?.['tabs'])!.props!['onChange'] as (kind: string) => void)(kind)
  navigate('/factory')
  const gone = search()
  gone.press('ArrowDown')
  pick(gone, 'Requirement')
  assert.deepEqual(gone.marked(), [])
  gone.press('Enter')
  await later()
  assert.equal(getRoute().path, '/factory')
  const kept = search()
  kept.press('ArrowDown')
  pick(kept, 'Work order')
  assert.deepEqual(kept.marked(), [0])
  kept.press('Enter')
  await later()
  assert.equal(getRoute().path, '/WO-1')
})
