import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import type { FactoryComment } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { fakeSaveState, showSaveState } from '../../../lib/remote/testing/saveState.ts'
import { getState, patch } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

const meta = {
  title: 'Pages/Factory comments',
  id: 'pages-factory-comments',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PATH = '/requirement/REQ-1'
const now = atClock(STORY_NOW)

const requirement = () => getState().requirements!.find(r => r.key === 'REQ-1')!
const threads = () => getState().factoryComments!.filter(one => one.on.id === requirement().id)
const newest = (): FactoryComment => threads().filter(one => !/^cmt-\d$/.test(one.id)).at(-1)!
const block = async (canvasElement: HTMLElement, id: string) => waitFor(() => {
  const found = canvasElement.querySelector<HTMLElement>(`[data-block="${id}"]`)
  if (!found || !canvasElement.querySelector('.cmt-tile, .cmt-stand')) throw new Error(`${id} is not there yet`)
  return found
})

async function select(canvasElement: HTMLElement, id: string, words: string) {
  const el = await block(canvasElement, id)
  const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode() as Text
  const from = text.data.indexOf(words)
  el.focus()
  getSelection()!.setBaseAndExtent(text, from, text, from + words.length)
  await waitFor(() => expect(within(canvasElement).getByRole('toolbar', { name: 'Selected text' })).toBeVisible())
}

const field = (canvasElement: HTMLElement) => within(canvasElement).findByRole('textbox', { name: 'Add a comment' })
const cardOf = (canvasElement: HTMLElement, id: string) => waitFor(() => {
  const found = canvasElement.querySelector<HTMLElement>(`article[data-thread="${id}"]`)
  if (!found) throw new Error(`No card for ${id}`)
  return found
})

async function openPane(canvasElement: HTMLElement) {
  await block(canvasElement, 'r1')
  const toggle = within(canvasElement).getByRole('button', { name: /^Comments, \d+ open$/ })
  if (toggle.getAttribute('aria-pressed') !== 'true') await userEvent.click(toggle)
  return within(await within(canvasElement).findByRole('complementary', { name: 'Comments' }))
}

export const Passage: Story = {
  ...page(PATH, { now }),
  name: 'Comment on a passage',
  play: async ({ canvasElement }) => {
    await select(canvasElement, 'r4', 'the amount')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Comment' }))
    await waitFor(async () => expect(await field(canvasElement)).toHaveFocus())
    await userEvent.keyboard('With or without tax?{Enter}')
    await expect(newest().quote).toEqual({ block: 'r4', text: 'the amount', start: 22 })
    const card = await cardOf(canvasElement, newest().id)
    await expect(within(card).getByText('With or without tax?')).toBeVisible()
    await waitFor(() => expect(document.activeElement?.closest('.side-pane, .doc-column')?.className, 'the keyboard keeps its place').toBeTruthy())
  },
}

export const TextStaysWithinReach: Story = {
  ...page(PATH, { now }),
  name: 'The comment button beside a paragraph never lies over the text',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Requirement title' })
    const block = canvasElement.querySelector<HTMLElement>('[data-block="r1"]')!
    await userEvent.hover(block)
    const button = await within(canvasElement).findByRole('button', { name: 'Comment on this block' })
    const { left, right, top } = block.getBoundingClientRect()
    for (const x of [left + 4, (left + right) / 2, right - 4]) await expect(block.contains(document.elementFromPoint(x, top + 12))).toBe(true)
    await expect(button.getBoundingClientRect().left).toBeGreaterThanOrEqual(right)
  },
}

export const PassageDark: Story = { ...Passage, name: 'Comment on a passage, dark', globals: { theme: 'dark' } }

export const TabInSelectedCode: Story = {
  ...page(PATH, { now }),
  name: 'Tab moves the selected code and does not jump to the comment button',
  play: async ({ canvasElement }) => {
    const line = await block(canvasElement, 'r1')
    line.focus()
    getSelection()!.selectAllChildren(line)
    getSelection()!.collapseToEnd()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('```')
    const code = await within(canvasElement).findByRole('textbox', { name: 'Code' })
    await waitFor(() => expect(code).toHaveFocus())
    document.execCommand('insertText', false, 'pay')
    await waitFor(() => expect(code.textContent).toBe('pay'))
    await select(canvasElement, code.dataset['block']!, 'pay')
    await userEvent.keyboard('{Tab}')
    await waitFor(() => expect(code.textContent).toBe('  pay'))
    await expect(code).toHaveFocus()
  },
}

export const PassageByKeyboard: Story = {
  ...page(PATH, { now }),
  name: 'Comment by keyboard, closed and kept',
  play: async ({ canvasElement }) => {
    await select(canvasElement, 'r1', 'Clients pay late')
    await userEvent.keyboard('{Control>}{Alt>}[KeyM]{/Alt}{/Control}')
    await waitFor(async () => expect(await field(canvasElement)).toHaveFocus())
    await userEvent.keyboard('Half a thought{Escape}')
    await waitFor(() => expect(within(canvasElement).queryByRole('textbox', { name: 'Add a comment' })).toBeNull())
    await expect(await block(canvasElement, 'r1')).toHaveFocus()
    await expect(getSelection()!.toString()).toBe('Clients pay late')
    await userEvent.keyboard('{Control>}{Alt>}[KeyM]{/Alt}{/Control}')
    await expect(await field(canvasElement)).toHaveValue('Half a thought')
  },
}

export const CriterionComment: Story = {
  ...page(PATH, { now }),
  name: 'Comment on a criterion, then change its words',
  play: async ({ canvasElement }) => {
    await block(canvasElement, 'r1')
    const criterion = within(canvasElement).getByRole('textbox', { name: 'Criterion 3' })
    await userEvent.click(criterion)
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Comment on this criterion' }))
    await waitFor(async () => expect(await field(canvasElement)).toHaveFocus())
    await userEvent.keyboard('Which one first?{Enter}')
    const { id, quote } = newest()
    await expect(quote?.block).toBe('c3')
    await userEvent.click(criterion)
    await userEvent.keyboard('{End} First English')
    await waitFor(() => expect(requirement().criteria[2]?.text).toMatch(/First English$/), { timeout: 3000 })
    const pane = await openPane(canvasElement)
    await expect(pane.getByText('Criterion 3, edited since')).toBeVisible()
    await expect(canvasElement.querySelector(`[data-tile~="${id}"]`)).toBeVisible()
  },
}

export const Reply: Story = {
  ...page(PATH, { now }),
  name: 'Reply in the comments pane',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    await userEvent.click(pane.getAllByRole('button', { name: 'Show 1 reply' })[0]!)
    await userEvent.click(await pane.findByRole('textbox', { name: 'Reply' }))
    await userEvent.keyboard('Good, that is enough.{Enter}')
    await waitFor(() => expect(threads().find(one => one.id === 'cmt-1')?.messages).toHaveLength(3))
    await expect(pane.getByText('Good, that is enough.')).toBeVisible()
  },
}

export const EditIsKept: Story = {
  ...page('/feedback/FB-6', { now }),
  name: 'An edited comment is kept when the field closes',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const edit = async () => {
      await userEvent.click(await c.findByRole('button', { name: 'Comment options' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
      return c.findByRole('textbox', { name: 'Edit comment' })
    }
    await userEvent.type(await c.findByRole('textbox', { name: 'Leave a comment' }), 'Asked for the address{Enter}')
    await userEvent.type(await edit(), ' again{Escape}')
    await waitFor(() => expect(c.queryByRole('textbox', { name: 'Edit comment' })).toBeNull())
    await expect(c.getByText('Asked for the address')).toBeVisible()
    await expect(await edit()).toHaveValue('Asked for the address again')
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByText('Asked for the address again')).toBeVisible()
    await expect(Object.keys(getState().composerDrafts).filter(key => key.startsWith('factory:comment-edit:'))).toEqual([])
  },
}

export const EditGivesFocusBack: Story = {
  ...page(PATH, { now }),
  name: 'Escape and Save give the focus back to the options of the edited comment',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    await userEvent.type(pane.getByRole('textbox', { name: 'Comment on the document' }), 'Asked for the address{Enter}')
    const card = within((await pane.findByText('Asked for the address')).closest('article')!)
    for (const keys of ['{Escape}', ' again{Enter}']) {
      await userEvent.click(card.getByRole('button', { name: 'Comment options' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
      await userEvent.type(await card.findByRole('textbox', { name: 'Edit comment' }), keys)
      await waitFor(() => expect(card.queryByRole('textbox', { name: 'Edit comment' })).toBeNull())
      await expect(card.getByRole('button', { name: 'Comment options' })).toHaveFocus()
    }
    await expect(card.getByText('Asked for the address again')).toBeVisible()
  },
}

export const ResolveAndReopen: Story = {
  ...page(PATH, { now }),
  name: 'Resolve and reopen',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    within(await cardOf(canvasElement, 'cmt-1')).getByRole('button', { name: 'Resolve thread' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(canvasElement.querySelector('.cmt-list [data-thread="cmt-1"]')).toBeNull())
    await waitFor(() => expect(canvasElement.querySelector('.cmt-list [data-thread="cmt-2"]')).toHaveFocus())
    await expect(canvasElement.querySelector('[data-tile~="cmt-1"]')).toBeNull()
    await userEvent.click(pane.getByRole('radio', { name: 'Resolved' }))
    await userEvent.click(within(await cardOf(canvasElement, 'cmt-1')).getByRole('button', { name: 'Reopen thread' }))
    await userEvent.click(pane.getByRole('radio', { name: 'Open 3' }))
    await waitFor(() => expect(canvasElement.querySelector('.cmt-list [data-thread="cmt-1"]')).toBeVisible())
  },
}

export const OlderText: Story = {
  ...page(PATH, { now }),
  name: 'The text was edited away',
  play: async ({ canvasElement }) => {
    await block(canvasElement, 'r3')
    patch('requirements', requirement().id, { body: requirement().body.map(one => one.id === 'r3' ? { ...one, text: 'The email goes out in the morning.' } as typeof one : one) })
    await waitFor(() => expect(canvasElement.querySelector('[data-tile~="cmt-1"], [data-stand="cmt-1"]')).toBeNull())
    await openPane(canvasElement)
    const card = within(await waitFor(() => canvasElement.querySelector<HTMLElement>('.cmt-list [data-thread="cmt-1"]')!))
    await waitFor(() => expect(card.getByText('Points at older text')).toBeVisible())
    await expect(card.getByText('What do we do for a client with offices in two time zones?')).toBeVisible()
  },
}

export const Offline: Story = {
  ...page(PATH, { now, beforeEach: () => showSaveState(fakeSaveState({ online: false, waiting: 0 })) }),
  name: 'Typed offline and kept',
  play: async ({ canvasElement }) => {
    await select(canvasElement, 'r5', 'one client')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Comment' }))
    await userEvent.type(await field(canvasElement), 'Or a whole company?')
    fireEvent.click(await block(canvasElement, 'r1'))
    await waitFor(() => expect(within(canvasElement).queryByRole('textbox', { name: 'Add a comment' })).toBeNull())
    await select(canvasElement, 'r5', 'one client')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Comment' }))
    await expect(await field(canvasElement)).toHaveValue('Or a whole company?')
    await userEvent.type(await field(canvasElement), '{Enter}')
    await waitFor(() => expect(screen.getByText('Or a whole company?')).toBeVisible())
  },
}

export const WholeDocument: Story = {
  ...page(PATH, { now }),
  name: 'Comment on the whole document',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    await userEvent.type(pane.getByRole('textbox', { name: 'Comment on the document' }), 'Ready for a blueprint?{Enter}')
    await expect(await pane.findByText('Whole document')).toBeVisible()
    await expect(newest().quote).toBeNull()
  },
}

export const Narrow: Story = {
  ...inFrame('pages-factory-comments--passage', 390, 'Comments at 390 px'),
  name: 'Comments, 390 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-comments--passage', (found: Document) => found.querySelector('.cmt-card'), 15000)
    const card = doc.querySelector('.cmt-card')!.getBoundingClientRect()
    await expect(card.right).toBeLessThanOrEqual(390)
    await expect(doc.querySelector('.doc-scroll')!.scrollWidth).toBeLessThanOrEqual(doc.querySelector('.doc-scroll')!.clientWidth)
  },
}

export const OnAMiddleWidePage: Story = {
  ...page(PATH, { now }),
  name: 'A tile opens its thread beside the text, not over it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('[data-tile~="cmt-1"], .cmt-stand')).not.toBeNull())
    const tile = canvasElement.querySelector<HTMLElement>('[data-tile~="cmt-1"]')
    if (!tile) return
    await userEvent.click(tile)
    const pane = await canvas.findByRole('complementary', { name: 'Comments' })
    await waitFor(() => expect(pane.querySelector('[data-thread="cmt-1"][data-active]')).toBeVisible())
    await expect(canvasElement.querySelector('.cmt-stand')).toBeNull()
  },
}
