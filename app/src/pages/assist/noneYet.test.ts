import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { update } = await import('../../lib/store.ts')
const { CommandMenu } = await import('./CommandMenu.tsx')

type Run = (event: object) => void

test('Open issue, Open project and Open document stay open when there is none yet, and say so', () => {
  emptyWorkspace()
  update({ issues: [], projects: [], documents: [] })
  for (const [row, said] of [['Open issue', 'No issues yet'], ['Open project', 'No projects yet'], ['Open document', 'No documents yet']] as const) {
    let closed = 0
    const page = drive(CommandMenu, { onClose: () => { closed++ } }, ['WorkspaceMenu', 'CommandMenu'])
    const find = (role: string) => [...items(page.shown())].find(item => item.props?.['role'] === role)?.props
    const type = (value: string) => { (find('combobox')!['onChange'] as Run)({ target: { value } }); page.shown() }
    const press = (key: string) => { (find('dialog')!['onKeyDown'] as Run)({ key, nativeEvent: { isComposing: false }, target: { value: '' }, preventDefault() {}, stopPropagation() {} }); page.shown() }
    const words = () => (find('status')?.['children'] as unknown[] | undefined)?.at(-1)
    type(row)
    press('Enter')
    assert.deepEqual([closed, words()], [0, said])
    type('abc')
    press('Enter')
    assert.deepEqual([closed, words()], [0, said])
    type('')
    press('Backspace')
    assert.equal(find('status'), undefined)
    page.leave()
  }
})
