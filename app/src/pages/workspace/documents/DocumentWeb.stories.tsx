import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { api } from '../../../lib/remote/index.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import type { Doc, DocumentVersion } from '../../../../../shared/index.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { addDeck } from './storySetups.ts'

const meta = {
  title: 'Pages/Document web access',
  id: 'pages-document-web',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'supplier-brief'
const DECK = 'market-entry-deck'
const at = '2027-01-15T09:00:00.000Z'
const dark = { globals: { theme: 'dark' } }

const version = (n: number): DocumentVersion => ({ id: `ver_${ID}_${n}`, document: ID, n, kind: 'document', reason: 'agent', by: 'legan', run: `run-${n}`, restoredFrom: null, rev: n, applied: true, kept: false, title: 'Supplier brief', bytes: 200, at })

const brief = (more: Partial<Doc> = {}) => () => {
  const me = getState().session.me
  const body = [{ id: 'brief-1', type: 'p' as const, text: 'The supplier can deliver on Monday and asks for a named contact.' }]
  update(s => ({
    documents: [{ id: ID, title: 'Supplier brief', owner: me, pinned: false, body, outside: true, updated: 'Jan 15', group: 'week', touched: Date.now(), ...more }, ...s.documents],
    documentVersions: [version(3), ...s.documentVersions ?? []],
  }))
  return '/document/' + ID
}

const row = () => screen.findByRole('group', { name: 'Web access' })
const question = 'Allow the web for this document?'

async function ask() {
  await userEvent.click(within(await row()).getByRole('button', { name: 'Allow the web' }))
  const dialog = await screen.findByRole('dialog', { name: question })
  await waitFor(() => expect(dialog).toBeVisible())
  return dialog
}

export const BeforeWork: Story = {
  ...page('/document', { setup: brief() }),
  name: 'A marked document says that Legan works without the web, before the first run',
  play: async () => {
    expect(await row()).toHaveTextContent('Legan treats text here as from someone else, so it works without the web')
    patch('documents', ID, { outside: undefined })
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Web access' })).toBeNull())
    patch('documents', ID, { outside: true })
    const shown = await row()
    await waitFor(() => expect(Math.abs(shown.getBoundingClientRect().left - screen.getByRole('textbox', { name: 'Title' }).getBoundingClientRect().left)).toBeLessThanOrEqual(1))
  },
}

export const Allowing: Story = {
  ...page('/document', { setup: brief() }),
  name: 'Allow the web for one document, turn it off, and see it end with newer text',
  play: async () => {
    const { documents } = api()
    const { allowWeb } = documents
    const asked: [string, boolean, number][] = []
    documents.allowWeb = async (id, allowed, seen) => {
      asked.push([id, allowed, seen])
      patch('documents', ID, { web: allowed ? { by: 'me', at } : null })
    }
    try {
      const dialog = await ask()
      expect(dialog).toHaveTextContent('the text of this document and what you attach to a request')
      expect(dialog).toHaveTextContent('Allow this only if you trust where it came from.')
      expect(asked).toEqual([])
      update(s => ({ documentVersions: [version(4), ...s.documentVersions ?? []] }))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Allow the web' }))
      await waitFor(async () => expect(await row()).toHaveTextContent('You allowed Legan to use the web here'))
      const off = within(await row()).getByRole('button', { name: 'Turn off' })
      await waitFor(() => expect(off).toBeEnabled())
      await userEvent.click(off)
      await waitFor(() => expect(asked).toEqual([[ID, true, 3], [ID, false, 4]]))
      patch('documents', ID, { web: { by: 'me', at } })
      await waitFor(async () => expect(await row()).toHaveTextContent('You allowed Legan to use the web here'))
      patch('documents', ID, { web: null })
      await waitFor(async () => expect(within(await row()).getByRole('button', { name: 'Allow the web' })).toBeEnabled())
    } finally { documents.allowWeb = allowWeb }
  },
}

export const Allowed: Story = {
  ...page('/document', { setup: brief({ web: { by: 'me', at } }) }),
  name: 'The web is allowed for a document',
  play: async () => { expect(within(await row()).getByRole('button', { name: 'Turn off' })).toBeVisible() },
}

export const Question: Story = {
  ...page('/document', { setup: brief() }),
  name: 'Allow the web for a document, the question',
  play: async () => { await ask() },
}

export const OnADeck: Story = {
  ...page('/document', { setup: () => {
    addDeck()
    patch('documents', DECK, { outside: true })
    return '/document/' + DECK
  } }),
  name: 'A marked deck has the same row, above slides that keep the whole width',
  play: async ({ canvasElement }) => {
    const shown = await row()
    expect(within(shown).getByRole('button', { name: 'Allow the web' })).toBeVisible()
    await waitFor(() => {
      const deck = canvasElement.querySelector('.dk-doc')!.getBoundingClientRect()
      expect(deck.width).toBe(canvasElement.querySelector('.dk-doc-body')!.clientWidth)
      expect(deck.top).toBeGreaterThanOrEqual(shown.getBoundingClientRect().bottom)
    })
  },
}

export const InLayout: Story = {
  ...page('/document', { setup: () => brief()() + '?view=layout' }),
  name: 'A marked document in Layout view has the row above its first page',
  play: async ({ canvasElement }) => {
    const shown = await row()
    await waitFor(() => expect(canvasElement.querySelector('.dl-sheet')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(shown.getBoundingClientRect().bottom))
  },
}

export const Writing: Story = {
  ...page('/document', { setup: brief() }),
  name: 'The row stays while a person writes in a marked document',
  play: async () => {
    const shown = await row()
    const { top } = shown.getBoundingClientRect()
    const block = await screen.findByText('The supplier can deliver on Monday and asks for a named contact.', { selector: '[data-block]' })
    await userEvent.click(block)
    await userEvent.keyboard('Our note. ')
    await waitFor(() => expect(block).toHaveTextContent('Our note.'))
    expect((await row()).getBoundingClientRect().top).toBe(top)
  },
}

const issue = () => getState().issues[0]!

export const WithAnIssue: Story = {
  ...page('/document', { setup: () => brief({ issue: issue().id, web: { by: 'me', at } })() }),
  name: 'A marked document of an issue leads to the answer on the issue',
  play: async () => {
    const found = await row()
    expect(found).toHaveTextContent(`Web access for this document is decided on ${issue().id}`)
    expect(within(found).queryByRole('button', { name: 'Allow the web' })).toBeNull()
    expect(within(found).queryByRole('button', { name: 'Turn off' })).toBeNull()
    expect(within(found).getByRole('button', { name: `Open ${issue().id}` })).toBeVisible()
  },
}

export const WithoutItsIssue: Story = {
  ...page('/document', { setup: brief({ issue: 'GONE-1', web: { by: 'me', at } }) }),
  name: 'A marked document whose issue is gone stays without the web',
  play: async () => {
    const found = await row()
    expect(found).toHaveTextContent('This document’s issue isn’t available, so Legan works without the web')
    expect(within(found).queryByRole('button')).toBeNull()
  },
}

export const BeforeWorkDark: Story = { ...BeforeWork, ...dark, name: 'A marked document before the first run, dark' }
export const AllowedDark: Story = { ...Allowed, ...dark, name: 'The web is allowed for a document, dark' }
export const QuestionDark: Story = { ...Question, ...dark, name: 'Allow the web for a document, the question, dark' }

const narrow = (id: string, title: string, theme = 'light'): Story => ({
  render: () => <iframe title={title} width={320} height={720} src={`iframe.html?id=pages-document-web--${id}&viewMode=story&globals=theme:${theme}`} />,
  name: title,
  play: async ({ canvasElement }) => {
    const frame = canvasElement.querySelector('iframe')!
    await waitFor(() => {
      const group = frame.contentDocument?.querySelector('[role=group][aria-label="Web access"]')
      expect(group).toBeTruthy()
      expect(group!.getBoundingClientRect().right).toBeLessThanOrEqual(320)
      expect(frame.contentDocument!.documentElement.scrollWidth).toBeLessThanOrEqual(320)
    }, { timeout: 10_000 })
  },
})

export const Narrow: Story = narrow('before-work', 'A marked document at 320 px')
export const NarrowDark: Story = narrow('before-work', 'A marked document at 320 px, dark', 'dark')
export const NarrowQuestion: Story = narrow('question', 'Allow the web for a document at 320 px, the question')
