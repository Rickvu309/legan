import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { update } = await import('../../lib/store.ts')
const { getRoute, navigate } = await import('../../lib/router.ts')
const { Menu } = await import('../../design-system/index.ts')
const { useMentions } = await import('./Mentions.tsx')
const { Search } = await import('./Search.tsx')

type Run = (event: object) => void
const pressed = (key: string) => ({ key, nativeEvent: { isComposing: false }, currentTarget: { contains: () => true }, target: { closest: () => null }, preventDefault() {}, stopPropagation() {} })
const partsOf = (page: ReturnType<typeof drive>) => [...items(page.shown())]
const markedIn = (page: ReturnType<typeof drive>) => partsOf(page).filter(item => String(item.props?.['className']).split(' ').includes('active')).length

function menuOf(first: string[], disabled: string[] = []) {
  const ran: string[] = []
  let labels = first
  const page = drive(function Shown() {
    return Menu({
      anchor: null, search: true, onClose() {}, onComplete() {},
      items: labels.map(label => ({ id: label, label, disabled: disabled.includes(label), onSelect: () => ran.push(label) })),
    })
  }, {})
  const on = (name: string) => partsOf(page).map(item => item.props?.[name]).find(value => typeof value === 'function') as Run
  return {
    ran, marked: () => markedIn(page),
    press: (key: string) => { on('onKeyDown')(pressed(key)); page.shown() },
    type: (value: string) => { on('onChange')({ target: { value } }); page.shown() },
    becomes: (next: string[]) => { labels = next },
  }
}

test('Enter in a menu takes the chosen row also when a row comes or goes above it', () => {
  const menu = menuOf(['Bàn', 'Ghế', 'Tủ'])
  menu.press('ArrowDown')
  menu.becomes(['An', 'Bàn', 'Ghế', 'Tủ'])
  menu.press('Enter')
  menu.becomes(['Ghế', 'Tủ'])
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['Ghế', 'Ghế'])
})

test('a chosen row that leaves the menu or is switched off leaves nothing marked, until an arrow or new words choose again', () => {
  const disabled: string[] = []
  const menu = menuOf(['Bàn', 'Ghế', 'Tủ'], disabled)
  menu.press('ArrowDown')
  menu.becomes(['Bàn', 'Tủ'])
  menu.press('Enter')
  assert.deepEqual([menu.marked(), menu.ran], [0, []])
  menu.press('ArrowUp')
  menu.press('Enter')
  assert.deepEqual(menu.ran.splice(0), ['Tủ'])
  disabled.push('Tủ')
  menu.press('Enter')
  assert.deepEqual([menu.marked(), menu.ran], [0, []])
  menu.type('Bàn')
  menu.press('Enter')
  assert.deepEqual(menu.ran, ['Bàn'])
})

test('Enter names the chosen record also when the list of records changes, and neither names nor sends when it has gone', () => {
  const field = { current: { value: '@bàn', selectionStart: 4, selectionEnd: 4, focus() {}, setSelectionRange() {} } as unknown as HTMLTextAreaElement }
  let found = ['FIN-1', 'FIN-2', 'FIN-3']
  const written: string[] = []
  let mention!: ReturnType<typeof useMentions>
  const page = drive(function Shown() {
    mention = useMentions(field, '@bàn', value => { written.push(value) }, () => found.map(key => ({ key, title: key, icon: 'file' })))
    return mention.list
  }, {})
  const press = (key: string) => {
    page.shown()
    const taken = mention.key(pressed(key) as unknown as Parameters<typeof mention.key>[0])
    page.shown()
    return taken
  }
  mention.look()
  press('ArrowDown')
  found = ['FIN-9', 'FIN-1', 'FIN-2', 'FIN-3']
  press('Enter')
  assert.deepEqual(written.splice(0), ['FIN-2 '])
  mention.look()
  press('ArrowDown')
  found = ['FIN-9', 'FIN-2', 'FIN-3']
  assert.deepEqual([press('Enter'), written], [true, []])
  press('ArrowDown')
  press('Enter')
  assert.deepEqual(written, ['FIN-9 '])
})

test('Enter in Search opens the chosen result also when another one comes above it, and nothing when it has gone', () => {
  emptyWorkspace()
  const issue = (n: number, updated: string): Issue => ({ id: `FIN-${n}`, team: 'fin', title: `Đặt bàn ${n}`, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p', updated })
  const first = [issue(1, '2026-12-03T00:00:00Z'), issue(2, '2026-12-02T00:00:00Z'), issue(3, '2026-12-01T00:00:00Z')]
  update(s => ({ issues: first, searchView: { ...s.searchView, order: 'updated' } }))
  navigate('/search?q=Đặt')
  const page = drive(Search, { query: { q: 'Đặt' } })
  const list = () => partsOf(page).map(item => item.props).find(props => props?.['activeKey'] !== undefined || props?.['renderItem'])
  const chosen = () => String(list()?.['activeKey'])
  const press = (key: string) => {
    const field = [...items(partsOf(page).map(item => item.props?.['title']))].find(item => item.props?.['role'] === 'combobox')
    const run = field!.props!['onKeyDown'] as Run
    run(pressed(key))
    page.shown()
  }
  press('ArrowDown')
  press('ArrowDown')
  assert.match(chosen(), /FIN-2$/)
  update({ issues: [issue(9, '2026-12-09T00:00:00Z'), ...first] })
  assert.match(chosen(), /FIN-2$/)
  update({ issues: [first[0]!, first[2]!] })
  press('Enter')
  assert.equal(getRoute().path, '/search')
  press('ArrowDown')
  assert.match(chosen(), /FIN-1$/)
  press('Enter')
  assert.equal(getRoute().path, '/issue/FIN-1')
})
