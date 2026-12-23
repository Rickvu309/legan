import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { FactorySuggestion } from '../../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../../design-system/testing/clock.ts'
import { getState, insert, patch } from '../../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../../StoryPage.tsx'
import { standIn } from '../../api.ts'

const meta = {
  title: 'Pages/Factory suggestion review',
  id: 'pages-factory-suggestions',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PATH = '/requirement/REQ-8'
const inToast = () => within(document.querySelector<HTMLElement>('.toasts')!)
const now = atClock(STORY_NOW)

const requirement = () => getState().requirements!.find(one => one.key === 'REQ-8')!
const paragraph = (id: string) => requirement().body.find(block => block.id === id)
const suggestion = (): FactorySuggestion => getState().factorySuggestions![0]!
const edited = (id: string, text: string) => patch('requirements', requirement().id, { body: requirement().body.map(block => block.id === id ? { ...block, text } as typeof block : block) })

async function reviewing(canvasElement: HTMLElement) {
  const bar = within(await within(canvasElement).findByRole('toolbar', { name: 'Review suggestions' }))
  const at = (text: string) => waitFor(() => expect(within(within(canvasElement).getByRole('toolbar', { name: 'Review suggestions' })).getByRole('img', { name: /^Change \d+ of \d+$/ })).toHaveTextContent(text))
  const active = () => canvasElement.querySelector<HTMLElement>('.doc-review [data-active]')?.dataset['change']
  return { bar, at, active }
}

export const Review: Story = {
  ...page(PATH, { now }),
  name: 'Seven changes in the text',
  play: async ({ canvasElement }) => {
    const { at } = await reviewing(canvasElement)
    await at('1 / 7')
    await expect(within(canvasElement).getByText('The agent suggests 7 changes.')).toBeVisible()
    await expect(canvasElement.querySelectorAll('.doc-review [data-state=removed]')).toHaveLength(2)
  },
}

export const ReviewDark: Story = { ...page(PATH, { now }), name: 'Seven changes, dark', globals: { theme: 'dark' } }

export const AcceptOne: Story = {
  ...page(PATH, { now }),
  name: 'Accept one, then Undo',
  play: async ({ canvasElement }) => {
    const { bar, at, active } = await reviewing(canvasElement)
    const before = paragraph('o1')
    const accept = bar.getByRole('button', { name: 'Accept' })
    await userEvent.click(accept)
    await at('1 / 6')
    await expect(active()).toBe('chg-2')
    await expect(accept).toHaveFocus()
    await expect(paragraph('o1')).not.toEqual(before)
    await userEvent.click(await inToast().findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(inToast().getByText('The suggestion is open again')).toBeVisible())
    await waitFor(() => expect(paragraph('o1')).toEqual(before))
    await at('1 / 7')
  },
}

export const UndoTooLate: Story = {
  ...page(PATH, { now }),
  name: 'Undo keeps later edits',
  play: async ({ canvasElement }) => {
    const { bar, at } = await reviewing(canvasElement)
    await userEvent.click(bar.getByRole('button', { name: 'Accept' }))
    await at('1 / 6')
    edited('o3', 'Written by hand.')
    await userEvent.click(await inToast().findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.getByText(/^This can’t be undone/)).toBeVisible())
    await expect(paragraph('o3')).toHaveProperty('text', 'Written by hand.')
  },
}

export const RejectOne: Story = {
  ...page(PATH, { now }),
  name: 'Reject one beside the text',
  play: async ({ canvasElement }) => {
    const { at } = await reviewing(canvasElement)
    const before = requirement().body
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Reject: keeps the paragraph as it is' }))
    await at('1 / 6')
    await expect(requirement().body).toEqual(before)
    await expect(within(canvasElement).getByRole('button', { name: 'Reject: keeps the list item as it is' })).toHaveFocus()
  },
}

export const AcceptAll: Story = {
  ...page(PATH, { now }),
  name: 'Accept all 7, Undo, and all 7 are open again',
  play: async ({ canvasElement }) => {
    const { bar, at } = await reviewing(canvasElement)
    const { body, criteria } = requirement()
    await userEvent.click(bar.getByRole('button', { name: 'Accept all 7' }))
    await waitFor(() => expect(screen.getByText('7 changes accepted in REQ-8')).toBeVisible())
    await expect(requirement().criteria).toHaveLength(3)
    await waitFor(() => expect(canvasElement.querySelector('.doc-review')).toBeNull())
    await userEvent.click(inToast().getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(requirement()).toMatchObject({ body, criteria }))
    await at('1 / 7')
    await expect(suggestion().changes.every(change => change.state === 'open')).toBe(true)
  },
}

export const RejectAll: Story = {
  ...page(PATH, { now }),
  name: 'Reject all, then Undo',
  play: async ({ canvasElement }) => {
    const { bar, at } = await reviewing(canvasElement)
    await userEvent.click(bar.getByRole('button', { name: 'Reject all' }))
    await waitFor(() => expect(suggestion().state).toBe('rejected'))
    await userEvent.click(await inToast().findByRole('button', { name: 'Undo' }))
    await at('1 / 7')
  },
}

export const Stale: Story = {
  ...page(PATH, { now, setup: () => edited('o1', 'Finance decides who gets reminders.') }),
  name: 'A change written for older text',
  play: async ({ canvasElement }) => {
    const { at } = await reviewing(canvasElement)
    await at('1 / 6')
    const list = within(within(canvasElement).getByRole('region', { name: 'Written for older text' }))
    await userEvent.click(list.getByRole('button', { name: /^Reject: Some clients/ }))
    await waitFor(() => expect(within(canvasElement).queryByRole('region', { name: 'Written for older text' })).toBeNull())
    await expect(paragraph('o1')).toHaveProperty('text', 'Finance decides who gets reminders.')
  },
}

export const Keys: Story = {
  ...page(PATH, { now }),
  name: 'Keys',
  play: async ({ canvasElement }) => {
    const { at, active } = await reviewing(canvasElement)
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await at('2 / 7')
    await userEvent.keyboard('{Alt>}{ArrowUp}{ArrowUp}{/Alt}')
    await at('7 / 7')
    await userEvent.keyboard('{Control>}{Backspace}{/Control}')
    await at('6 / 6')
    await expect(active()).toBe('chg-6')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await at('5 / 5')
    await userEvent.keyboard('{Control>}{Shift>}{Enter}{/Shift}{/Control}')
    await waitFor(() => expect(suggestion().state).toBe('accepted'))
  },
}

export const Unreachable: Story = {
  ...page(PATH, { now, beforeEach: () => {
    standIn.reachable = false
    return () => { standIn.reachable = true }
  } }),
  name: 'Legan can’t be reached',
  play: async ({ canvasElement }) => {
    const { bar, at } = await reviewing(canvasElement)
    await userEvent.click(bar.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(screen.getByText('Legan can’t be reached. Nothing is lost.')).toBeVisible())
    await at('1 / 7')
    standIn.reachable = true
    await userEvent.click(bar.getByRole('button', { name: 'Accept' }))
    await at('1 / 6')
  },
}

export const NextDocument: Story = {
  ...page(PATH, { now, setup: () => insert('factorySuggestions', { ...suggestion(), id: 'sug-next', of: 'rqm-9', why: 'Refunds belong here too.', changes: [
    { id: 'chg-title', state: 'open', decidedAt: null, part: 'title', before: 'Payments', after: 'Payments and refunds' },
  ] }) }),
  name: 'Review next document',
  play: async ({ canvasElement }) => {
    const { bar } = await reviewing(canvasElement)
    await userEvent.click(bar.getByRole('button', { name: 'Accept all 7' }))
    const next = await within(canvasElement).findByRole('button', { name: 'Review next document' })
    await waitFor(() => expect(next).toHaveFocus())
    await userEvent.click(next)
    await expect(await within(canvasElement).findByRole('heading', { name: /Payments and refunds/ })).toBeVisible()
  },
}

export const ReviewNarrow: Story = {
  ...inFrame('pages-factory-suggestions--review', 390, 'Suggestions at 390 px'),
  name: 'Seven changes, 390 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-suggestions--review', (found: Document) => found.querySelector('.doc-bar'))
    const bar = within(doc.querySelector<HTMLElement>('.doc-bar')!)
    await userEvent.click(bar.getByRole('button', { name: 'More' }))
    await waitFor(() => expect(within(doc.body).getByRole('menuitem', { name: /Accept all 7/ })).toBeVisible())
    const scroll = doc.querySelector('.doc-scroll')!
    await expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth)
  },
}
