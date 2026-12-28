import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Block } from '../../../../../shared/index.ts'
import { getState, reset, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { Editor } from './Editor.tsx'

const asked = fn<() => void>()
const saved = fn<(blocks: Block[]) => void>()

const meta = {
  title: 'Pages/Slash list',
  id: 'pages-slash-list',
  tags: ['!autodocs'],
  component: Editor,
  parameters: pageParameters,
  args: { initial: [{ id: 'above', type: 'p', text: 'Rent is due on Friday.' }, { id: 'line', type: 'p', text: '' }], onChange: saved, onAskLegan: asked },
  render: args => <div style={{ width: 'min(640px, 90vw)', padding: 40 }}><Editor {...args} /></div>,
  beforeEach: () => { reset(); asked.mockClear(); saved.mockClear() },
} satisfies Meta<typeof Editor>

export default meta

type Story = StoryObj<typeof meta>

const ASK = 'Ask Legan to draft'
const INSERTS = ['Heading 1', 'Heading 2', 'Heading 3', 'Bulleted list', 'Numbered list', 'Checklist', 'Quote', 'Code block', 'Callout', 'Table', 'Picture', 'Link an issue', 'Link a document']
const PAGE = 'pages-slash-list--slash-page'

const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
const lineIn = (root: ParentNode) => root.querySelector<HTMLElement>('[data-block="line"]')!
const listIn = (root: HTMLElement) => within(root).findByRole('listbox', { name: 'Insert' })
const noListIn = (root: HTMLElement) => waitFor(() => expect(within(root).queryByRole('listbox', { name: 'Insert' })).toBeNull())
const optionsOf = (list: HTMLElement) => within(list).getAllByRole('option')
const wordsOf = (list: HTMLElement) => optionsOf(list).map(option => option.textContent.trim())

const caretOffset = (line: HTMLElement) => {
  const sel = line.ownerDocument.getSelection()!
  if (!line.contains(sel.anchorNode)) return null
  const range = line.ownerDocument.createRange()
  range.selectNodeContents(line)
  range.setEnd(sel.anchorNode!, sel.anchorOffset)
  return range.toString().length
}

const within1 = (inner: DOMRect, outer: DOMRect) => inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1 && inner.left >= outer.left - 1 && inner.right <= outer.right + 1

const namesOption = async (line: HTMLElement, list: HTMLElement, option: HTMLElement, when: string) => {
  await expect(line, `${when}: the line is a combobox`).toHaveAttribute('role', 'combobox')
  await expect(line, `${when}: it is open`).toHaveAttribute('aria-expanded', 'true')
  await expect(line, `${when}: it controls the list`).toHaveAttribute('aria-controls', list.id)
  await expect(line, `${when}: it points at the highlighted entry`).toHaveAttribute('aria-activedescendant', option.id)
  await expect(option).toHaveAttribute('aria-selected', 'true')
  await expect(line, `${when}: the line keeps its own name`).toHaveAccessibleName('Text')
}

const plainLine = async (line: HTMLElement, when: string) => {
  await expect(line, `${when}: the line is a text field`).toHaveAttribute('role', 'textbox')
  for (const name of ['aria-expanded', 'aria-controls', 'aria-activedescendant', 'aria-autocomplete']) await expect(line, when).not.toHaveAttribute(name)
  await expect(line, `${when}: the line keeps its own name`).toHaveAccessibleName('Text')
}

function addPageNotes() {
  const me = getState().session.me
  const body: Block[] = [
    ...Array.from({ length: 14 }, (_, i): Block => ({ id: 'notes-' + i, type: 'p', text: 'Morning sales held at 410 cups a day through November, with the queue peaking at 7:40 on most weekdays.' })),
    { id: 'line', type: 'p', text: '' },
  ]
  update(s => ({ documents: [{ id: 'slash-notes', title: 'Riverside kiosk field notes', owner: me, body, visibility: 'Only you', draft: true, updated: 'Jan 15', touched: Date.now() }, ...s.documents] }))
}

export const SlashPage: Story = { ...page('/document/slash-notes', { setup: addPageNotes }), name: 'Slash list, a document whose last line is empty' }

const onLastLineAt = (width: number): Story => ({
  ...inFrame(PAGE, width, `Slash list at ${width}px`),
  name: `Slash list in a ${width}px window, opens whole and in view under the last line, on ${ASK}`,
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, PAGE, found => !!lineIn(found))
    const line = lineIn(doc)
    line.scrollIntoView({ block: 'end' })
    line.focus()
    await settle()
    doc.execCommand('insertText', false, '/')
    const list = await listIn(doc.body)
    await settle()
    const options = optionsOf(list)
    await expect(options.map(option => option.textContent.trim())).toEqual([ASK, ...INSERTS])
    await namesOption(lineIn(doc), list, options[0]!, 'opened')
    await expect(list.scrollTop, 'the list opens at its top').toBe(0)
    await expect(within1(options[1]!.getBoundingClientRect(), list.getBoundingClientRect()), 'Heading 1 is in view').toBe(true)

    const box = list.closest<HTMLElement>('.ws-slash')!
    const body = list.closest<HTMLElement>('.panel-body')!
    await expect(within1(box.getBoundingClientRect(), body.getBoundingClientRect()), 'the whole list is in view').toBe(true)
    await expect(lineIn(doc).getBoundingClientRect().top, 'the line stays in view above it').toBeGreaterThanOrEqual(body.getBoundingClientRect().top - 1)
    await expect(box.getBoundingClientRect().right, 'the list ends with the text column').toBeLessThanOrEqual(list.closest('.ws-editor')!.getBoundingClientRect().right + 1)
    await expect(body.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(body.clientWidth + 1)
    for (const option of options) await expect(option.scrollWidth, `${option.textContent} fits its row`).toBeLessThanOrEqual(option.clientWidth + 1)
    if (width > 390) await expect(win.getComputedStyle(box).width, 'with room the list keeps its width').toBe('272px')
  },
})

export const SlashListAt320: Story = onLastLineAt(320)
export const SlashListAt390: Story = onLastLineAt(390)
export const SlashListAt1440: Story = onLastLineAt(1440)

export const SlashListCombobox: Story = {
  name: 'Slash list, typing filters it, the arrows move in it and Escape gives the caret back',
  play: async ({ canvasElement }) => {
    const line = lineIn(canvasElement)
    await plainLine(line, 'at rest')
    line.focus()
    await userEvent.keyboard('/')
    let list = await listIn(canvasElement)
    await expect(list.children, 'the list holds only its entries').toHaveLength(optionsOf(list).length)
    await namesOption(line, list, optionsOf(list)[0]!, 'opened')
    await userEvent.keyboard('{ArrowDown}')
    await namesOption(line, list, optionsOf(list)[1]!, 'one down')
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    await namesOption(line, list, optionsOf(list).at(-1)!, 'up from the first')

    await userEvent.keyboard('{Escape}')
    await noListIn(canvasElement)
    await plainLine(line, 'after Escape')
    await expect(line, 'the caret is still in the line').toHaveFocus()
    await expect(caretOffset(line), 'after the typed sign').toBe(1)

    await userEvent.keyboard('head')
    list = await listIn(canvasElement)
    await expect(line).toHaveTextContent('/head')
    await expect(wordsOf(list), 'typing filters').toEqual(['Heading 1', 'Heading 2', 'Heading 3'])
    await namesOption(line, list, optionsOf(list)[0]!, 'filtered')
    await userEvent.keyboard('{Backspace}{Backspace}{Backspace}{Backspace}')
    await expect(wordsOf(list), 'and gives the whole list back').toEqual([ASK, ...INSERTS])
    await userEvent.keyboard('zzz')
    await noListIn(canvasElement)
    await plainLine(line, 'with no match')
  },
}

export const SlashListCloses: Story = {
  name: 'Slash list, closes when the caret leaves its line',
  play: async ({ canvasElement }) => {
    const line = lineIn(canvasElement)
    line.focus()
    await userEvent.keyboard('/')
    const list = await listIn(canvasElement)
    await userEvent.click(list.closest('.ws-slash')!.querySelector('.ws-slash-head')!)
    await expect(line, 'a press on the list leaves the caret in the line').toHaveFocus()
    await expect(list).toBeVisible()
    canvasElement.querySelector<HTMLElement>('[data-block="above"]')!.focus()
    await noListIn(canvasElement)
    await plainLine(line, 'left')
    await expect(line).toHaveTextContent('/')
  },
}

export const SlashListAsk: Story = {
  name: 'Slash list, Enter on the first entry asks Legan and leaves the line empty',
  play: async ({ canvasElement }) => {
    lineIn(canvasElement).focus()
    await userEvent.keyboard('/')
    const list = await listIn(canvasElement)
    await expect(list.closest('.ws-slash')).toHaveTextContent('Review the draft before sharing.')
    await userEvent.keyboard('{Enter}')
    await expect(asked).toHaveBeenCalledTimes(1)
    await expect(saved.mock.lastCall![0].find(block => block.id === 'line')).toMatchObject({ type: 'p', text: '' })
  },
}

const pointerOn = (option: HTMLElement, moved: number) => {
  const at = option.getBoundingClientRect()
  for (const type of ['mouseover', 'mousemove']) option.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: at.left + 20, clientY: at.top + 8, movementX: 0, movementY: moved }))
}

export const SlashListUnderPointer: Story = {
  name: 'Slash list, opened under a resting pointer it stays on the first entry, and a move of the pointer highlights',
  play: async ({ canvasElement }) => {
    const line = lineIn(canvasElement)
    line.focus()
    await userEvent.keyboard('/')
    const list = await listIn(canvasElement)
    pointerOn(optionsOf(list)[4]!, 0)
    await settle()
    await namesOption(line, list, optionsOf(list)[0]!, 'with the pointer at rest on the fifth entry')
    pointerOn(optionsOf(list)[4]!, 3)
    await waitFor(() => expect(optionsOf(list)[4], 'after a move').toHaveAttribute('aria-selected', 'true'))
    await namesOption(line, list, optionsOf(list)[4]!, 'after a move')
    await userEvent.keyboard('{ArrowUp}')
    pointerOn(optionsOf(list)[4]!, 0)
    await settle()
    await namesOption(line, list, optionsOf(list)[3]!, 'with the arrows, the pointer at rest')
    await userEvent.keyboard('{Enter}')
    await expect(saved.mock.lastCall![0].find(block => block.id === 'line')).toMatchObject({ type: 'h', level: 3 })
  },
}

export const SlashListInDescription: Story = {
  name: 'Slash list, a description says what goes in it, and offers no draft from Legan',
  args: { initial: [], onAskLegan: undefined, takesPictures: false, placeholder: 'Add description…' },
  play: async ({ canvasElement }) => {
    const line = canvasElement.querySelector<HTMLElement>('.ws-editor [data-block]')!
    const says = () => getComputedStyle(line, '::before').content
    await expect(says(), 'at rest').toBe('"Add description…"')
    line.focus()
    await expect(says(), 'with the caret').toBe('"Type / for commands"')
    await userEvent.keyboard('/')
    const list = await listIn(canvasElement)
    await expect(wordsOf(list)).toEqual(INSERTS.filter(name => name !== 'Picture'))
    await namesOption(line, list, optionsOf(list)[0]!, 'opened')
    await expect(list.closest('.ws-slash'), 'nothing speaks of a draft').not.toHaveTextContent('draft')
    await userEvent.keyboard('{Escape}{Backspace}')
    line.blur()
    await waitFor(() => expect(says(), 'left empty').toBe('"Add description…"'))
  },
}

export const DescriptionAtRest: Story = {
  name: 'Description, empty and at rest',
  args: { initial: [], onAskLegan: undefined, takesPictures: false, placeholder: 'Add description…' },
}
