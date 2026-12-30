import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { update } = await import('../../lib/store.ts')
const { CommandMenu } = await import('./CommandMenu.tsx')

type Run = (event: object) => void

test('Open issue, Open project and Open document stay open when there is none yet, and say so', () => {
  emptyWorkspace()
  update({ issues: [], projects: [], documents: [] })
  for (const [row, text] of [['Open issue', 'No issues yet'], ['Open project', 'No projects yet'], ['Open document', 'No documents yet']] as const) {
    let closed = 0
    const page = drive(CommandMenu, { onClose: () => { closed++ } }, ['WorkspaceMenu', 'CommandMenu'])
    const find = (role: string) => [...items(page.shown())].find(item => item.props?.['role'] === role)?.props
    const type = (value: string) => { (find('combobox')!['onChange'] as Run)({ target: { value } }); page.shown() }
    const press = (key: string) => { (find('dialog')!['onKeyDown'] as Run)({ key, nativeEvent: { isComposing: false }, target: { value: '' }, preventDefault() {}, stopPropagation() {} }); page.shown() }
    const words = () => (find('status')!['children'] as { props: { children: unknown[] } } | false) || null
    const said = () => words()?.props.children.at(-1)
    const list = () => [find('combobox')!['aria-expanded'], find('combobox')!['aria-controls'], find('listbox')?.['id']]
    const drawn = () => { const [open, controls, id] = list(); return open === true && !!id && controls === id }
    assert.deepEqual([words(), drawn()], [null, true], 'the status is there before it has words')
    type(row)
    press('Enter')
    assert.deepEqual([closed, said()], [0, text])
    assert.deepEqual(list(), [false, undefined, undefined], 'the field names no list while none is drawn')
    type('abc')
    press('Enter')
    assert.deepEqual([closed, said()], [0, text])
    type('')
    press('Backspace')
    assert.deepEqual([words(), drawn()], [null, true])
    page.leave()
  }
})
