import { useState, type ComponentProps } from 'react'
import type { Block } from '../../../../../shared/index.ts'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button, Inline, Sheet } from '../../../design-system/index.ts'
import { reset } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { documentMarkdown } from './DocumentActions.tsx'
import { Editor } from './Editor.tsx'

const saved = fn<(blocks: Block[]) => void>()
const asked = fn<(picked: { blockId: string | null; text: string; blocks: Block[] }) => void>()

const meta = {
  title: 'Pages/Document editor',
  id: 'pages-document-editor',
  tags: ['!autodocs'],
  component: Editor,
  parameters: pageParameters,
  args: { initial: [], onChange: saved, onAskAbout: asked },
  render: args => <div style={{ width: 'min(640px, 90vw)', padding: 40 }}><Editor {...args} /></div>,
  beforeEach: () => { reset(); saved.mockClear(); asked.mockClear() },
} satisfies Meta<typeof Editor>

export default meta

type Story = StoryObj<typeof meta>

const at = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`.ws-b[data-block="${id}"]`)!
const latest = () => saved.mock.lastCall![0]
const shape = () => latest().map(b => [b.type, 'text' in b ? b.text : ''])

function caretAt(el: HTMLElement, offset: number) {
  el.focus()
  getSelection()!.collapse(el.firstChild ?? el, offset)
}

const insertText = (text: string) => document.execCommand('insertText', false, text)

const drawn = () => new Promise(resolve => requestAnimationFrame(resolve))

const caret = () => {
  const s = getSelection()!
  return [s.anchorNode?.parentElement?.closest('[data-block]')?.getAttribute('data-block'), s.anchorOffset]
}

let reads = 0
const counted = (id: string): Block => ({ id, type: 'p', get text() { reads++; return 'Paragraph ' + id } })
const LONG = Array.from({ length: 200 }, (_, i) => counted('long-' + i))

export const TypingTouchesOneBlock: Story = {
  name: 'Document editor, a key in a long document draws one block',
  args: { initial: LONG },
  play: async ({ canvasElement }) => {
    const target = at(canvasElement, 'long-3')
    caretAt(target, target.textContent.length)
    await userEvent.keyboard('a')
    reads = 0
    await userEvent.keyboard('bc')
    await expect(target).toHaveTextContent('Paragraph long-3abc')
    await expect(reads, 'reads of the 199 blocks nobody typed in').toBe(0)
  },
}

export const KeysActOnTheLatestText: Story = {
  name: 'Document editor, splitting, joining and moving use the text as it is now',
  args: { initial: [{ id: 'a', type: 'p', text: 'First' }, { id: 'b', type: 'p', text: 'Second' }, { id: 'c', type: 'p', text: 'Third' }] },
  play: async ({ canvasElement }) => {
    caretAt(at(canvasElement, 'a'), 5)
    await userEvent.keyboard(' one')
    caretAt(at(canvasElement, 'c'), 5)
    await userEvent.keyboard(' one')
    await expect(shape()).toEqual([['p', 'First one'], ['p', 'Second'], ['p', 'Third one']])

    caretAt(at(canvasElement, 'b'), 3)
    await userEvent.keyboard('{Enter}')
    await expect(shape()).toEqual([['p', 'First one'], ['p', 'Sec'], ['p', 'ond'], ['p', 'Third one']])
    await expect(caret()).toEqual([latest()[2]!.id, 0])

    await userEvent.keyboard('{Backspace}')
    await expect(shape()).toEqual([['p', 'First one'], ['p', 'Second'], ['p', 'Third one']])
    await expect(caret()).toEqual(['b', 3])

    caretAt(at(canvasElement, 'b'), 0)
    await userEvent.keyboard('{ArrowUp}')
    await expect(caret()).toEqual(['a', 9])
    await userEvent.keyboard('{ArrowDown}')
    await expect(caret()).toEqual(['b', 0])
  },
}

export const ShortcutsUndoAndSlash: Story = {
  name: 'Document editor, a typed rule undoes and the slash menu changes its own block',
  args: { initial: [{ id: 'a', type: 'p', text: '' }, { id: 'b', type: 'p', text: 'Keep me' }, { id: 'c', type: 'p', text: '' }] },
  play: async ({ canvasElement }) => {
    caretAt(at(canvasElement, 'b'), 7)
    await userEvent.keyboard('!')
    caretAt(at(canvasElement, 'a'), 0)
    await userEvent.keyboard('- ')
    await expect(shape()).toEqual([['li', ''], ['p', 'Keep me!'], ['p', '']])
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(shape()).toEqual([['p', '- '], ['p', 'Keep me!'], ['p', '']])
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(shape(), 'a second undo does not bring the list back').toEqual([['p', ''], ['p', 'Keep me!'], ['p', '']])

    caretAt(at(canvasElement, 'c'), 0)
    await userEvent.keyboard('/head')
    await expect(screen.getByRole('listbox', { name: 'Insert' })).toBeVisible()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect(latest().map(b => b.type)).toEqual(['p', 'p', 'h'])
    await expect(latest()[1]).toMatchObject({ text: 'Keep me!' })
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Insert' })).toBeNull())
  },
}

const numbersShown = (root: HTMLElement) => [...root.querySelectorAll('.wx-num')].map(n => n.textContent.trim())

const STEPS: Block[] = [
  { id: 'a', type: 'ol', text: 'Install the app' }, { id: 'b', type: 'code', text: 'legan start' },
  { id: 'c', type: 'ol', start: 2, text: 'Sign in' }, { id: 'd', type: 'ol', text: 'Open a document' },
]

export const StepsCountOn: Story = {
  name: 'Document editor, numbered steps count on after a code block',
  args: { initial: STEPS },
  play: async ({ canvasElement }) => {
    await expect(numbersShown(canvasElement)).toEqual(['1.', '2.', '3.'])
    caretAt(at(canvasElement, 'c'), 7)
    await userEvent.keyboard('{Enter}')
    await expect(numbersShown(canvasElement)).toEqual(['1.', '2.', '3.', '4.'])
    await expect(latest().map(b => ('start' in b ? b.start : null))).toEqual([null, null, 2, null, null])
    caretAt(at(canvasElement, 'c'), 0)
    await userEvent.keyboard('{Enter}')
    await expect(numbersShown(canvasElement), 'a new step above the first one takes its number').toEqual(['1.', '2.', '3.', '4.', '5.'])
    await userEvent.keyboard('{Control>}z{/Control}')
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(latest()).toEqual(STEPS)
    await expect(documentMarkdown({ title: 'Setup', body: STEPS }), 'copied as Markdown').toContain('\n\n2. Sign in\n\n1. Open a document')
  },
}

export const TableCodeAndChecklist: Story = {
  name: 'Document editor, a table, a code block and a checklist keep every edit',
  args: { initial: [
    { id: 't', type: 'table', rows: [['Item', 'Owner'], ['Rent', 'Lan']] },
    { id: 'k', type: 'check', text: 'Call the bank', done: false },
    { id: 'x', type: 'code', text: 'total = 1' },
    { id: 'z', type: 'p', text: 'End' },
  ] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Row 2, column 1' }), ' 2026')
    await userEvent.type(c.getByRole('textbox', { name: 'Row 2, column 2' }), ' Anh')
    await userEvent.click(c.getByRole('button', { name: 'Add row' }))
    await userEvent.click(c.getByRole('checkbox', { name: 'Done' }))
    await expect(latest()[0]).toMatchObject({ rows: [['Item', 'Owner'], ['Rent 2026', 'Lan Anh'], ['', '']] })
    await expect(latest()[1]).toMatchObject({ done: true })
    await userEvent.click(c.getByRole('button', { name: 'Remove code block' }))
    await userEvent.click(c.getByRole('button', { name: 'Remove table' }))
    await expect(shape()).toEqual([['check', 'Call the bank'], ['p', 'End']])
  },
}

export const SelectionAcrossBlocks: Story = {
  name: 'Document editor, a selection across blocks asks about the text as it is now',
  args: { initial: [{ id: 'a', type: 'p', text: 'Costs rose' }, { id: 'b', type: 'p', text: 'Sales held' }, { id: 'c', type: 'p', text: 'Other' }] },
  play: async ({ canvasElement }) => {
    caretAt(at(canvasElement, 'b'), 10)
    await userEvent.keyboard(' steady')
    getSelection()!.setBaseAndExtent(at(canvasElement, 'a').firstChild!, 6, at(canvasElement, 'b').firstChild!, 17)
    await userEvent.keyboard('{Control>}j{/Control}')
    await expect(asked).toHaveBeenCalledTimes(1)
    const picked = asked.mock.lastCall![0]
    await expect(picked).toMatchObject({ blockId: 'a', text: 'rose\nSales held steady' })
    await expect(picked.blocks[1]).toMatchObject({ text: 'Sales held steady' })
  },
}

const DRAFT: Block[] = [{ id: 'a', type: 'p', text: 'One' }, { id: 'b', type: 'p', text: 'Two' }]
const WRITTEN: Block[] = [{ id: 'n', type: 'h', text: 'Summary' }, { id: 'a', type: 'p', text: 'One, longer' }, { id: 'b', type: 'p', text: 'Two' }]

function Arriving() {
  const [incoming, setIncoming] = useState<Block[]>()
  return (
    <div style={{ width: 'min(640px, 90vw)', padding: 40 }}>
      <Button data-testid="arrive" onMouseDown={e => e.preventDefault()} onClick={() => setIncoming(WRITTEN)}>Legan saves</Button>
      <Editor initial={DRAFT} incoming={incoming} onChange={saved} />
    </div>
  )
}

export const LeganWritesWhileOpen: Story = {
  name: 'Document editor, text Legan saves lands in its own blocks and the caret stays',
  render: () => <Arriving />,
  play: async ({ canvasElement }) => {
    const mine = at(canvasElement, 'b')
    caretAt(mine, 2)
    await userEvent.click(within(canvasElement).getByTestId('arrive'))
    await waitFor(() => expect(at(canvasElement, 'n')).toHaveTextContent('Summary'))
    await expect(at(canvasElement, 'a')).toHaveTextContent('One, longer')
    await expect(at(canvasElement, 'b')).toBe(mine)
    await expect(caret()).toEqual(['b', 2])
    await userEvent.keyboard('x')
    await expect(shape()).toEqual([['h', 'Summary'], ['p', 'One, longer'], ['p', 'Twxo']])
  },
}

const ORDER: Block[] = [{ id: 'a', type: 'p', text: 'One' }, { id: 'line', type: 'issue', ref: 'ADV-1' }, { id: 'b', type: 'p', text: 'Two' }, { id: 'c', type: 'p', text: 'Three' }]

function LineRemoved({ removed }: { removed: string }) {
  const [incoming, setIncoming] = useState<Block[]>()
  return (
    <div style={{ width: 'min(640px, 90vw)', padding: 40 }}>
      <Button onMouseDown={e => e.preventDefault()} onClick={() => setIncoming(ORDER.filter(b => b.id !== removed))}>Someone deletes the line</Button>
      <Editor initial={ORDER} incoming={incoming} onChange={saved} />
    </div>
  )
}

const typesAfterRemoval = (removed: string, offset: number, lands: string, shown: string): Story => ({
  render: () => <LineRemoved removed={removed} />,
  play: async ({ canvasElement }) => {
    const leaked = fn<(key: string) => void>()
    const heard = (e: KeyboardEvent) => { if (!canvasElement.querySelector('.ws-editor')!.contains(e.target as Node)) leaked(e.key) }
    addEventListener('keydown', heard)
    try {
      caretAt(at(canvasElement, removed), offset)
      await userEvent.click(within(canvasElement).getByRole('button', { name: 'Someone deletes the line' }))
      await waitFor(() => expect(at(canvasElement, removed)).toBeNull())
      await expect(at(canvasElement, lands)).toHaveFocus()
      await userEvent.keyboard('cups')
      await expect(leaked, 'no letter goes to the page').not.toHaveBeenCalled()
      await expect(at(canvasElement, lands)).toHaveTextContent(shown)
    } finally {
      removeEventListener('keydown', heard)
    }
  },
})

export const LineDeletedWhileTyping: Story = {
  ...typesAfterRemoval('b', 1, 'a', 'Onecups'),
  name: 'Document editor, someone deletes the line being typed in and the cursor goes to the end of the line above',
}

export const FirstLineDeletedWhileTyping: Story = {
  ...typesAfterRemoval('a', 3, 'b', 'Twocups'),
  name: 'Document editor, someone deletes the first line and the cursor goes to the line that is first now',
}

const SHOPS: Block[] = [{ id: 'shops', type: 'table', rows: [['Shop', 'Growth'], ['Sao Mai', '18%'], ['Bến Lức', '12%']] }]
const NOTE_ADDED: Block[] = [{ id: 'note', type: 'p', text: 'Checked in May' }, ...SHOPS]
const REORDERED: Block[] = [{ id: 'note', type: 'p', text: 'Checked in May' }, { id: 'shops', type: 'table', rows: [['Shop', 'Growth'], ['Bến Lức', '12%'], ['Sao Mai', '18%']] }]

function TableArriving() {
  const [incoming, setIncoming] = useState<Block[]>()
  return (
    <div style={{ width: 'min(640px, 90vw)', padding: 40 }}>
      <Button data-testid="note" onClick={() => setIncoming(NOTE_ADDED)}>Legan adds a note</Button>
      <Button data-testid="reorder" onClick={() => setIncoming(REORDERED)}>Legan reorders the table</Button>
      <Editor initial={SHOPS} incoming={incoming} onChange={saved} />
    </div>
  )
}

const linkField = () => screen.findByRole('textbox', { name: 'Link' })
async function linkOnCell(canvasElement: HTMLElement) {
  const cell = within(canvasElement).getByRole('textbox', { name: 'Row 2, column 1' })
  cell.focus()
  getSelection()!.selectAllChildren(cell)
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(await linkField(), 'https://example.com/sao-mai')
}

export const LinkStaysWithItsCell: Story = {
  name: 'Document editor, a link being typed for a cell never lands on another row',
  render: () => <TableArriving />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await linkOnCell(canvasElement)
    c.getByTestId('note').click()
    await waitFor(() => expect(at(canvasElement, 'note')).toHaveTextContent('Checked in May'))
    await expect(await linkField()).toHaveValue('https://example.com/sao-mai')
    c.getByTestId('reorder').click()
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Row 2, column 1' })).toHaveTextContent('Bến Lức'))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Link' }), 'the link box closes when its table changes').toBeNull())
    await expect(canvasElement.querySelectorAll('.ed-table a')).toHaveLength(0)
  },
}

const SNIPPET = Array.from({ length: 50 }, (_, i) => `\t</pre><item> ${i} &lt; 50\n`).join('\n')

function pasteText(el: HTMLElement, value: string) {
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', value)
  clipboardData.setData('text/html', '<b>formatted</b>')
  el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
}

async function pastesCodeOnce(canvasElement: HTMLElement) {
  const code = at(canvasElement, 'code')
  caretAt(code, 5)
  getSelection()!.extend(code.firstChild!, 8)
  pasteText(code, SNIPPET.replaceAll('\n', '\r\n'))
  const text = 'left ' + SNIPPET + ' right'
  await waitFor(() => expect(code.textContent).toBe(text))
  await expect(saved, 'one paste is one edit').toHaveBeenCalledTimes(1)
  await expect(shape()).toEqual([['code', text]])
  await expect(code.childElementCount, 'the field holds only text').toBe(0)
  await expect(caret(), 'the caret stands after the pasted code').toEqual(['code', 5 + SNIPPET.length])
  const last = code.previousElementSibling!.lastElementChild!.getBoundingClientRect()
  await expect(last.top, 'the line of the caret is in the window').toBeGreaterThanOrEqual(0)
  await expect(last.bottom, 'the line of the caret is in the window').toBeLessThanOrEqual(innerHeight + 0.5)
  await userEvent.keyboard('{Control>}z{/Control}')
  await waitFor(() => expect(code.textContent).toBe('left old right'))
  await userEvent.keyboard('{Control>}y{/Control}')
  await waitFor(() => expect(code.textContent).toBe(text))
}

export const PasteCodeOnce: Story = {
  name: 'Document editor, pasted code replaces the selection in one edit and one undo',
  args: { initial: [{ id: 'code', type: 'code', text: 'left old right' }] },
  render: args => <WithControls {...args} />,
  play: ({ canvasElement }) => pastesCodeOnce(canvasElement),
}

export const PasteCodeOnceWithoutABar: Story = {
  name: 'Document editor without a bar, pasted code replaces the selection in one edit and one undo',
  args: { initial: [{ id: 'code', type: 'code', text: 'left old right' }] },
  play: ({ canvasElement }) => pastesCodeOnce(canvasElement),
}

export const IndentSelectedCode: Story = {
  name: 'Document editor, Tab and Shift+Tab move the selected lines of code and keep the focus',
  args: { initial: [{ id: 'code', type: 'code', text: 'one\ntwo\n\nthree\nfour' }] },
  render: args => <WithControls {...args} />,
  play: async ({ canvasElement }) => {
    const code = at(canvasElement, 'code')
    const plain = 'one\ntwo\n\nthree\nfour', moved = 'one\n  two\n\n  three\nfour'
    await waitFor(() => expect(within(canvasElement).getByRole('button', { name: 'Bold' })).toBeEnabled())
    caretAt(code, 5)
    getSelection()!.extend(code.firstChild!, 15)
    await within(canvasElement).findByRole('button', { name: 'Ask Legan' })
    let left = 0
    const leaves = () => { left += 1 }
    code.addEventListener('blur', leaves)
    try {
      await userEvent.keyboard('{Tab}')
      await waitFor(() => expect(shape()).toEqual([['code', moved]]))
      await waitFor(() => expect(getSelection()!.toString()).toBe('wo\n\n  three\n'))
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
      await waitFor(() => expect(shape()).toEqual([['code', plain]]))
      await expect(saved).toHaveBeenCalledTimes(2)
      await userEvent.keyboard('{Control>}z{/Control}')
      await waitFor(() => expect(code.textContent).toBe(moved))
      await userEvent.keyboard('{Control>}y{/Control}')
      await waitFor(() => expect(code.textContent).toBe(plain))
      await expect(left, 'the focus never leaves the code').toBe(0)
    } finally {
      code.removeEventListener('blur', leaves)
    }
  },
}

export const UndoWithoutABar: Story = {
  name: 'Document editor without a bar, undo goes back step by step to the first letter and stops there',
  args: { initial: [{ id: 'a', type: 'p', text: '' }] },
  play: async ({ canvasElement }) => {
    caretAt(at(canvasElement, 'a'), 0)
    await userEvent.keyboard('Notes{Enter}')
    await userEvent.keyboard('```')
    await waitFor(() => expect(shape()).toEqual([['p', 'Notes'], ['code', '']]))
    insertText('total')
    await expect(shape()).toEqual([['p', 'Notes'], ['code', 'total']])
    const back = [
      [['p', 'Notes'], ['code', '']],
      [['p', 'Notes'], ['p', '```']],
      [['p', 'Notes'], ['p', '']],
      [['p', 'Notes']],
      [['p', '']],
      [['p', '']],
      [['p', '']],
    ]
    for (const step of back) {
      await userEvent.keyboard('{Control>}z{/Control}')
      await waitFor(() => expect(shape()).toEqual(step))
    }
    await userEvent.keyboard('{Control>}y{/Control}')
    await waitFor(() => expect(shape()).toEqual([['p', 'Notes']]))
  },
}

export const RedoFromEditMenu: Story = {
  name: 'Document editor, Redo from the Edit menu restores the word after Undo',
  args: { initial: [{ id: 'a', type: 'p', text: '' }] },
  play: async ({ canvasElement }) => {
    const paragraph = (text: string) => waitFor(() => {
      expect(shape()).toEqual([['p', text]])
      expect(at(canvasElement, 'a').textContent).toBe(text)
    })
    caretAt(at(canvasElement, 'a'), 0)
    insertText('Notes')
    await paragraph('Notes')
    document.execCommand('undo')
    await paragraph('')
    document.execCommand('redo')
    await paragraph('Notes')
  },
}

export const ComposingNothing: Story = {
  name: 'Document editor, a composition that is given up leaves no step to undo and keeps the redo',
  args: { initial: [{ id: 'a', type: 'p', text: '' }, { id: 'code', type: 'code', text: 'only' }] },
  play: async ({ canvasElement }) => {
    const write = async (el: HTMLElement, ...texts: string[]) => {
      await fireEvent.compositionStart(el)
      for (const text of texts) {
        el.textContent = text
        getSelection()!.collapse(el.firstChild ?? el, text.length)
        await fireEvent.input(el, { inputType: 'insertCompositionText', data: text, isComposing: true })
        await drawn()
      }
      await fireEvent.compositionEnd(el)
    }
    const text = at(canvasElement, 'a'), code = at(canvasElement, 'code')
    caretAt(text, 0)
    await userEvent.keyboard('x')
    await userEvent.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(text.textContent).toBe(''))
    await write(text, 'n', 'ni', '')
    caretAt(code, 4)
    await write(code, 'only', 'onlyn', 'only')
    await userEvent.keyboard('{Control>}y{/Control}')
    await waitFor(() => expect(shape()).toEqual([['p', 'x'], ['code', 'only']]))
    await write(code, 'onlyn', 'only你')
    await waitFor(() => expect(shape()).toEqual([['p', 'x'], ['code', 'only你']]))
    await userEvent.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(shape()).toEqual([['p', 'x'], ['code', 'only']]))
    await userEvent.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(shape()).toEqual([['p', ''], ['code', 'only']]))
  },
}

export const LeaveCodeByKeyboard: Story = {
  name: 'Document editor, Escape leaves a code block without changing it',
  args: { initial: [{ id: 'code', type: 'code', text: 'only block' }] },
  play: async ({ canvasElement }) => {
    const code = at(canvasElement, 'code')
    caretAt(code, 4)
    fireEvent.keyDown(code, { key: 'Escape', isComposing: true })
    await expect(code, 'Escape first belongs to the word that is being composed').toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(code).not.toHaveFocus()
    await expect(saved).not.toHaveBeenCalled()
    await expect(code.textContent).toBe('only block')
  },
}

const closed = fn<() => void>()

export const LeaveCodeInASheet: Story = {
  name: 'Document editor in a side sheet, Escape leaves the code, a second Escape closes the sheet',
  args: { initial: [{ id: 'code', type: 'code', text: 'only block' }] },
  beforeEach: () => { closed.mockClear() },
  render: args => (
    <div style={{ height: '100dvh' }}>
      <Sheet id="code-sheet" label="Test case" onClose={closed} record={<><Editor {...args} /><Button>After the text</Button></>}>{null}</Sheet>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const code = await waitFor(() => { const el = at(canvasElement, 'code'); expect(el).not.toBeNull(); return el })
    caretAt(code, 4)
    fireEvent.keyDown(code, { key: 'Escape', isComposing: true })
    await expect(code, 'Escape first belongs to the word that is being composed').toHaveFocus()
    await expect(closed).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    await expect(code).not.toHaveFocus()
    await expect(closed, 'the first Escape leaves the sheet open').not.toHaveBeenCalled()
    await expect(document.activeElement, 'the focus does not jump to the top of the sheet, so Tab goes on from the code').toBe(document.body)
    await userEvent.keyboard('{Escape}')
    await expect(closed).toHaveBeenCalledTimes(1)
    await expect(saved).not.toHaveBeenCalled()
  },
}

export const PastedCellsUndoAfterAnArrow: Story = {
  name: 'Document editor, pasted cells still undo after the cursor moves, and stop after the next change',
  args: { initial: SHOPS },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const rows = () => { const b = latest()[0]!; return b.type === 'table' ? b.rows : null }
    const paste = () => {
      const cell = c.getByRole('textbox', { name: 'Row 2, column 1' })
      caretAt(cell, 0)
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', 'An Phú\t21%\nLong Hải\t9%')
      cell.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    }
    paste()
    await waitFor(() => expect(rows()).toEqual([['Shop', 'Growth'], ['An Phú', '21%'], ['Long Hải', '9%']]))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Row 3, column 2' })).toHaveFocus())
    await userEvent.keyboard('{ArrowLeft}{ArrowUp}{Control>}z{/Control}')
    await expect(rows()).toEqual([['Shop', 'Growth'], ['Sao Mai', '18%'], ['Bến Lức', '12%']])

    paste()
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Row 3, column 2' })).toHaveFocus())
    await userEvent.keyboard('!{Control>}z{/Control}')
    await expect(rows()![1], 'a later change is not thrown away').toEqual(['An Phú', '21%'])
  },
}

type Controls = Parameters<NonNullable<ComponentProps<typeof Editor>['controls']>>[0]

function WithControls(props: ComponentProps<typeof Editor>) {
  const [controls, setControls] = useState<Controls>(null)
  const hold = (e: { preventDefault: () => void }) => e.preventDefault()
  return (
    <div style={{ width: 'min(640px, 90vw)', padding: 40 }}>
      <Inline onMouseDown={hold}>
        <Button disabled={!controls} aria-pressed={controls?.view.marks.includes('b')} onClick={() => controls?.run.mark('b')}>Bold</Button>
        <Button aria-pressed={controls?.view.kind === 'h2'} onClick={() => controls?.run.turn('h2')}>Heading</Button>
        <Button disabled={!controls?.view.canUndo} onClick={() => controls?.run.undo()}>Undo</Button>
        <Button disabled={!controls?.view.canRedo} onClick={() => controls?.run.redo()}>Redo</Button>
      </Inline>
      <Editor {...props} controls={setControls} />
    </div>
  )
}

export const DrivenByABar: Story = {
  name: 'Document editor, a bar makes text bold, turns it into a heading, and undoes both',
  args: { initial: [{ id: 'one', type: 'p', text: 'Clients pay late' }] },
  render: args => <WithControls {...args} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const line = () => at(canvasElement, 'one')
    line().focus()
    const range = document.createRange()
    range.setStart(line().firstChild!, 0)
    range.setEnd(line().firstChild!, 7)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    await waitFor(() => expect(c.getByRole('button', { name: 'Bold' })).toBeEnabled())
    await userEvent.click(c.getByRole('button', { name: 'Bold' }))
    await waitFor(() => expect(line().innerHTML, 'the bar makes the selected word bold').toBe('<b>Clients</b> pay late'))
    await waitFor(() => expect(c.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true'))
    await userEvent.click(c.getByRole('button', { name: 'Heading' }))
    await expect(shape()).toEqual([['h', 'Clients pay late']])
    await userEvent.click(c.getByRole('button', { name: 'Undo' }))
    await expect(shape()).toEqual([['p', 'Clients pay late']])
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(line().innerHTML).toBe('Clients pay late')
    await expect(c.getByRole('button', { name: 'Undo' })).toBeDisabled()
    await userEvent.click(c.getByRole('button', { name: 'Redo' }))
    await expect(line().innerHTML, 'redo brings the bold word back').toBe('<b>Clients</b> pay late')
  },
}

const TABLE: Block = { id: 't', type: 'table', rows: [['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ']] }

export const RemovedTableComesBack: Story = {
  name: 'Document editor, undo right after Remove table brings the table back, and so for code and a link',
  args: { initial: [{ id: 'a', type: 'p', text: 'Chi phí' }, TABLE, { id: 'x', type: 'code', text: 'total = 1' }, { id: 'l', type: 'issue', ref: 'ENG-1' }, { id: 'z', type: 'p', text: 'Hết' }] },
  play: async ({ canvasElement }) => {
    const all = ['p', 'table', 'code', 'issue', 'p']
    const kinds = () => latest().map(b => b.type)
    for (const [name, type] of [['Remove table', 'table'], ['Remove code block', 'code'], ['Remove link', 'issue']] as const) {
      await userEvent.click(within(canvasElement).getByRole('button', { name }))
      await expect(kinds()).toEqual(all.filter(kind => kind !== type))
      await expect(document.activeElement, 'the editor has the focus').toHaveAttribute('contenteditable')
      await userEvent.keyboard('{Control>}z{/Control}')
      await waitFor(() => expect(kinds(), name).toEqual(all))
    }
    await expect(latest()[1]).toMatchObject(TABLE)
  },
}

export const RemovedOnlyTableComesBack: Story = {
  name: 'Document editor, undo brings back a table that stood alone',
  args: { initial: [TABLE] },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Remove table' }))
    await expect(shape()).toEqual([['p', '']])
    await userEvent.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(latest()).toEqual([TABLE]))
  },
}

export const TableRowsAndColumnsGo: Story = {
  name: 'Document editor, a row and a column of a table can be deleted, inserted and moved',
  args: { initial: [{ id: 't', type: 'table', rows: [['Mục', 'Ghi chú', 'Số tiền'], ['Bàn', '', '4.200.000 đ'], ['Ghế', '', '8.200.000 đ']] }, { id: 'z', type: 'p', text: 'Hết' }] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const rows = () => (latest()[0] as Extract<Block, { type: 'table' }>).rows
    const choose = async (cell: string, name: string) => {
      const field = c.getByRole('textbox', { name: cell })
      await userEvent.click(field)
      await fireEvent.contextMenu(field)
      await userEvent.click(await screen.findByRole('menuitem', { name }))
      await waitFor(() => expect(screen.queryByRole('menuitem', { name })).toBeNull())
    }
    await choose('Row 2, column 1', 'Delete row')
    await waitFor(() => expect(rows()).toEqual([['Mục', 'Ghi chú', 'Số tiền'], ['Ghế', '', '8.200.000 đ']]))
    await expect(document.activeElement).toBe(c.getByRole('textbox', { name: 'Row 2, column 1' }))
    await choose('Row 2, column 2', 'Delete column')
    await waitFor(() => expect(rows()).toEqual([['Mục', 'Số tiền'], ['Ghế', '8.200.000 đ']]))
    await choose('Row 2, column 1', 'Insert row above')
    await waitFor(() => expect(rows()).toEqual([['Mục', 'Số tiền'], ['', ''], ['Ghế', '8.200.000 đ']]))
    await userEvent.keyboard('Tủ')
    await waitFor(() => expect(rows()[1]).toEqual(['Tủ', '']))
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await waitFor(() => expect(rows()).toEqual([['Mục', 'Số tiền'], ['Ghế', '8.200.000 đ'], ['Tủ', '']]))
    await userEvent.keyboard('{Control>}z{/Control}{Control>}z{/Control}{Control>}z{/Control}')
    await waitFor(() => expect(rows()).toEqual([['Mục', 'Số tiền'], ['Ghế', '8.200.000 đ']]))
    await userEvent.keyboard('{Control>}z{/Control}{Control>}z{/Control}')
    await waitFor(() => expect(rows()).toEqual([['Mục', 'Ghi chú', 'Số tiền'], ['Bàn', '', '4.200.000 đ'], ['Ghế', '', '8.200.000 đ']]))
  },
}

export const TableMenuOpen: Story = {
  name: 'Document editor, the menu for the row and the column of a cell stands open',
  args: { initial: [{ id: 't', type: 'table', rows: [['Mục', 'Ghi chú', 'Số tiền'], ['Bàn', 'Gỗ sồi', '4.200.000 đ'], ['Ghế', 'Sáu chiếc', '8.200.000 đ']] }, { id: 'z', type: 'p', text: 'Hết' }] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('textbox', { name: 'Row 2, column 2' }))
    await userEvent.click(await c.findByRole('button', { name: 'Row and column' }))
    const menu = within(await screen.findByRole('menu', { name: 'Row and column' }))
    for (const name of ['Insert row above', /^Move row down/, 'Delete row', 'Insert column left', 'Move column right', 'Delete column']) {
      await waitFor(() => expect(menu.getByRole('menuitem', { name })).toBeVisible())
    }
  },
}

export const TableMenuLeavesTheBrowsers: Story = {
  name: 'Document editor, a long press and a right click on selected words keep the menu of the browser, a button has the one of the table',
  args: { initial: [{ id: 't', type: 'table', rows: [['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ'], ['Ghế', '8.200.000 đ']] }, { id: 'z', type: 'p', text: 'Hết' }] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const rows = () => (latest()[0] as Extract<Block, { type: 'table' }>).rows
    const field = c.getByRole('textbox', { name: 'Row 3, column 1' })
    const button = c.getByRole('button', { name: 'Row and column' })
    await expect(button, 'no cell had the caret yet').toBeDisabled()
    const press = async (pointerType: string) => {
      const how = { bubbles: true, cancelable: true, button: 2, pointerType }
      await fireEvent(field, new PointerEvent('pointerdown', how))
      const menu = new PointerEvent('contextmenu', how)
      await fireEvent(field, menu)
      return menu.defaultPrevented
    }
    await userEvent.click(field)
    await expect(await press('touch'), 'a long press is left to the browser').toBe(false)
    getSelection()!.selectAllChildren(field)
    await expect(await press('mouse'), 'a right click on selected words is left to the browser').toBe(false)
    await expect(screen.queryByRole('menu')).toBeNull()
    getSelection()!.collapseToEnd()
    await expect(await press('mouse'), 'a right click without a selection opens the menu of the table').toBe(true)
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Delete row' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await userEvent.click(field)
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete row' }))
    await waitFor(() => expect(rows()).toEqual([['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ']]))
    await waitFor(() => expect(document.activeElement).toBe(c.getByRole('textbox', { name: 'Row 2, column 1' })))
    await expect(button, 'the caret stands in the row that is left').toBeEnabled()
    await userEvent.click(at(canvasElement, 'z'))
    await waitFor(() => expect(button, 'the caret left the table').toBeDisabled())
  },
}

export const UnsafeDesignSource: Story = {
  args: {
    initial: [
      '<script>document.title="changed"</script>',
      '<div onclick="alert(1)">Click</div>',
      '<!-- hidden -->',
      '<img src="/private">',
      '<style>body{background:url(/private)}</style>',
      '<meta http-equiv="refresh" content="0;url=/private">',
    ].map((html, i) => ({ type: 'code', id: String(i), text: `<!doctype html><html data-design><head><title>Unsafe</title></head><body>${html}</body></html>` })),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getAllByText(/Preview unavailable/)).toHaveLength(6)
    await expect(canvas.getAllByRole('textbox', { name: 'Code' })).toHaveLength(6)
    await expect(canvasElement.querySelector('iframe')).toBeNull()
  },
}

const sampleDesign = '<!doctype html><html data-design><head><title>Invoice / Empty</title></head><body>No invoices</body></html>'

export const EditAroundDesign: Story = {
  args: {
    initial: [
      { type: 'p', id: 'before', text: 'Before' },
      { type: 'code', id: 'design', text: sampleDesign },
      { type: 'p', id: 'after', text: 'After' },
      { type: 'code', id: 'unfinished', text: sampleDesign.slice(0, -1) },
    ],
  },
  play: async ({ canvasElement }) => {
    const after = at(canvasElement, 'after')
    caretAt(after, 0)
    await userEvent.keyboard('{Backspace}')
    await expect(after).toHaveTextContent('After')
    await expect(saved).not.toHaveBeenCalled()
    await userEvent.keyboard('{ArrowUp}')
    await expect(at(canvasElement, 'before')).toHaveFocus()
    const code = at(canvasElement, 'unfinished')
    caretAt(code, sampleDesign.length - 1)
    insertText('>')
    await waitFor(() => expect(code.textContent).toBe(sampleDesign))
    await expect(code).toHaveFocus()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Preview' }))
    await expect(canvasElement.querySelectorAll('iframe')).toHaveLength(2)
  },
}
