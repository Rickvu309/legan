import { useState, type ComponentProps } from 'react'
import type { Block } from '../../../../../shared/index.ts'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button, Inline } from '../../../design-system/index.ts'
import { reset } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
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
    await expect(latest().map(b => b.type)).toEqual(['p', 'p', 'p'])

    caretAt(at(canvasElement, 'c'), 0)
    await userEvent.keyboard('/head')
    await expect(screen.getByRole('listbox', { name: 'Insert' })).toBeVisible()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect(latest().map(b => b.type)).toEqual(['p', 'p', 'h'])
    await expect(latest()[1]).toMatchObject({ text: 'Keep me!' })
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Insert' })).toBeNull())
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

export const PasteCodeOnce: Story = {
  name: 'Document editor, a multiline paste replaces selected code in one edit',
  args: { initial: [{ id: 'code', type: 'code', text: 'left old right' }] },
  render: args => <WithControls {...args} />,
  play: async ({ canvasElement }) => {
    const code = at(canvasElement, 'code')
    const codeCaret = () => {
      const selection = getSelection()!
      if (!selection.isCollapsed || !code.contains(selection.anchorNode)) return null
      const before = selection.getRangeAt(0).cloneRange()
      before.setStart(code, 0)
      return before.toString().length
    }
    caretAt(code, 5)
    getSelection()!.extend(code.firstChild!, 8)
    const snippet = Array.from({ length: 50 }, (_, i) => `\t</pre><item> ${i} &lt; 50\n`).join('\n')
    const paste = (value: string) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', value)
      clipboardData.setData('text/html', '<b>formatted</b>')
      code.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    }
    paste(snippet.replaceAll('\n', '\r\n'))
    const text = 'left ' + snippet + ' right'
    await waitFor(() => expect(code.textContent).toBe(text))
    await expect(saved).toHaveBeenCalledTimes(1)
    await expect(shape()).toEqual([['code', text]])
    await expect(code.childElementCount).toBe(0)
    await expect(codeCaret()).toBe(5 + snippet.length)
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(code.textContent).toBe('left old right')
    await userEvent.keyboard('{Control>}y{/Control}')
    await expect(code.textContent).toBe(text)

    getSelection()!.collapse(code, code.childNodes.length)
    paste('\u200b')
    await waitFor(() => expect(shape()).toEqual([['code', text + '\u200b']]))
    paste('\n')
    await waitFor(() => expect(shape()).toEqual([['code', text + '\u200b\n']]))
    paste('last')
    await waitFor(() => expect(shape()).toEqual([['code', text + '\u200b\nlast']]))
    await expect(codeCaret()).toBe(text.length + 6)

    paste('\n')
    await waitFor(() => expect(shape()).toEqual([['code', text + '\u200b\nlast\n']]))
    await userEvent.keyboard('{Control>}z{/Control}')
    await userEvent.keyboard('{Control>}y{/Control}')
    caretAt(code, 0)
    getSelection()!.extend(code.firstChild!, text.length + 7)
    paste('replacement\n')
    await waitFor(() => expect(shape()).toEqual([['code', 'replacement\n']]))
    await expect(codeCaret()).toBe('replacement\n'.length)
  },
}

export const ReplaceFinalCodeLine: Story = {
  name: 'Document editor, replacing the last line of code keeps the preceding line break',
  args: { initial: [{ id: 'code', type: 'code', text: 'first\nlast' }] },
  render: args => <WithControls {...args} />,
  play: async ({ canvasElement }) => {
    const code = at(canvasElement, 'code')
    caretAt(code, 6)
    getSelection()!.extend(code.firstChild!, 10)
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'changed')
    code.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    await waitFor(() => expect(shape()).toEqual([['code', 'first\nchanged']]))
    await expect(saved).toHaveBeenCalledTimes(1)
    await expect(caret()).toEqual(['code', 13])
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(code.textContent).toBe('first\nlast')
    await userEvent.keyboard('{Control>}y{/Control}')
    await expect(code.textContent).toBe('first\nchanged')
    await expect(caret()).toEqual(['code', 13])
    await userEvent.keyboard('{Control>}z{/Control}')
    caretAt(code, 2)
    await userEvent.keyboard('{Control>}y{/Control}')
    await expect(caret()).toEqual(['code', 2])
  },
}

export const TypeAfterCodeRedo: Story = {
  name: 'Document editor, typing after a browser redo stays on the last visible code line',
  args: { initial: [{ id: 'code', type: 'code', text: 'foo\nbar' }] },
  play: async ({ canvasElement }) => {
    const code = at(canvasElement, 'code')
    caretAt(code, 4)
    getSelection()!.extend(code.firstChild!, 7)
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '\n')
    code.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    await waitFor(() => expect(shape()).toEqual([['code', 'foo\n\n']]))
    document.execCommand('undo')
    await waitFor(() => expect(shape()).toEqual([['code', 'foo\nbar']]))
    document.execCommand('redo')
    await waitFor(() => expect(shape()).toEqual([['code', 'foo\n\n']]))
    document.execCommand('insertText', false, 'x')
    await waitFor(() => expect(shape()).toEqual([['code', 'foo\n\nx']]))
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
