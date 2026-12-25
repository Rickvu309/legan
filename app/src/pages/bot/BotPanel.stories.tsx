import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { atClock } from '../../design-system/testing/clock.ts'
import { getState, update } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { inFrame, page, pageParameters } from '../StoryPage.tsx'
import type { Source } from './conversation.ts'
import { InPanel } from './InPanel.tsx'
import { issueOf, NOW, scripted, sessionOf, WORK } from './testing/day.ts'

export default {
  title: 'Pages/Bot in the panel',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const PAGE = '/documents'
const panel = () => screen.findByRole('complementary', { name: 'Agent' })
const field = (root: HTMLElement) => within(root).findByRole('textbox', { name: 'Message Legan' })
const press = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
  return panel()
}

function talking(from: () => Source, conversation: boolean | null = true, setup: () => void = () => {}, path = PAGE) {
  return page(path, {
    now: atClock(NOW.toISOString()),
    beforeEach: () => {
      const { Conversation, readConversation } = actions
      const source = from()
      actions.Conversation = ({ typed, onOff }) => <InPanel source={source} typed={typed} onOff={onOff} />
      actions.readConversation = () => new Promise(() => {})
      return () => { Object.assign(actions, { Conversation, readConversation }) }
    },
    setup: () => {
      update(state => ({ issues: [...WORK.map(issueOf), ...state.issues], agentSessions: WORK.map(sessionOf), ...(conversation !== null && { conversation }) }))
      setup()
    },
  })
}

const newChat = async () => within(await panel()).getByRole('button', { name: 'New chat, chat history' })

const asking = () => update({ agentPanel: { key: 'asking', path: PAGE, talk: 'asking' } })

export const Conversation: Story = {
  ...talking(() => scripted()),
  play: async () => {
    const root = await press()
    await waitFor(() => expect(root.querySelectorAll('.as-msg').length).toBeGreaterThan(30))
    await waitFor(() => expect(within(root).getByRole('heading', { name: 'Bot' })).toBeVisible())
    await expect(within(root).getByRole('link', { name: 'Open Bot' })).toHaveAttribute('href', expect.stringMatching(/\/bot$/))
    await expect(within(root).queryByRole('button', { name: /chat history|New chat/ })).toBeNull()
    await waitFor(async () => expect(await field(root)).toHaveFocus())
    await expect(await field(root)).toHaveValue('')
  },
}
export const ConversationDark: Story = { ...Conversation, globals: { theme: 'dark' } }
export const ConversationPhone: Story = inFrame('pages-bot-in-the-panel--conversation', 390, 'The conversation in the panel on a phone')

export const Loading: Story = {
  ...talking(() => ({ ...scripted(), page: () => new Promise<never>(() => {}) })),
  name: 'Typing while the conversation loads',
  play: async () => {
    const root = await press()
    await userEvent.type(await field(root), 'Is the studio open on Friday?{Enter}')
    await expect(await field(root)).toHaveValue('Is the studio open on Friday?')
    await expect(within(root).getByRole('button', { name: 'Send' })).toHaveAttribute('aria-disabled', 'true')
  },
}

let open = () => {}

export const KeepsTheCursor: Story = {
  ...talking(() => {
    const source = scripted()
    const waits = new Promise<void>(done => { open = done })
    return { ...source, page: async before => { await waits; return source.page(before) } }
  }),
  name: 'Text and cursor stay when the conversation arrives',
  play: async () => {
    const root = await press()
    const before = await field(root) as HTMLTextAreaElement
    await userEvent.type(before, 'Is the studio open?')
    before.setSelectionRange(3, 6)
    open()
    await waitFor(() => expect(root.querySelectorAll('.as-msg').length).toBeGreaterThan(30))
    const after = await field(root) as HTMLTextAreaElement
    await expect(after).toHaveFocus()
    await expect([after.value, after.selectionStart, after.selectionEnd]).toEqual(['Is the studio open?', 3, 6])
  },
}

export const NotLoaded: Story = {
  ...talking(() => ({ ...scripted(), page: () => Promise.reject(new TypeError('offline')) })),
  name: 'The conversation did not load',
  play: async () => {
    const root = await press()
    await expect(await within(root).findByRole('alert')).toHaveTextContent('Couldn’t load Bot')
    await waitFor(async () => expect(await field(root)).toBeVisible())
  },
}

let online = false

export const TryAgain: Story = {
  ...talking(() => {
    const source = scripted()
    online = false
    return { ...source, page: before => (online ? source.page(before) : Promise.reject(new TypeError('offline'))) }
  }),
  name: 'Try again loads the conversation and keeps the draft',
  play: async () => {
    const root = await press()
    await within(root).findByRole('alert')
    await userEvent.type(await field(root), 'Is the studio open?')
    online = true
    await userEvent.click(within(root).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(root.querySelectorAll('.as-msg').length).toBeGreaterThan(30))
    await expect(within(root).queryByRole('alert')).toBeNull()
    await expect(await field(root)).toHaveValue('Is the studio open?')
    await expect(getState().composerDrafts?.['bot']).toBe('Is the studio open?')
  },
}

let answers: ((on: boolean | null) => void)[] = []

export const RequestFailed: Story = {
  ...talking(() => scripted(), null, () => {
    answers = []
    actions.readConversation = () => new Promise(done => { answers.push(done) })
    asking()
  }),
  name: 'The request failed, and the next opening asks again',
  play: async () => {
    const box = within(await panel()).getByRole('textbox', { name: 'Ask Legan' }) as HTMLTextAreaElement
    await userEvent.type(box, 'Book the room')
    box.setSelectionRange(2, 5)
    await expect(answers).toHaveLength(1)
    answers[0]!(null)
    await waitFor(newChat)
    const after = within(await panel()).getByRole('textbox', { name: 'Ask Legan' }) as HTMLTextAreaElement
    await expect(after).toHaveFocus()
    await expect([after.value, after.selectionStart, after.selectionEnd]).toEqual(['Book the room', 2, 5])
    await expect(getState().conversation).toBeUndefined()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    asking()
    await waitFor(() => expect(answers).toHaveLength(2))
    answers[1]!(true)
    await within(await panel()).findByRole('link', { name: 'Open Bot' })
  },
}

export const Asking: Story = {
  ...talking(() => scripted(), null, asking),
  name: 'Before it is known, then on',
  play: async () => {
    const root = await panel()
    const box = within(root).getByRole('textbox', { name: 'Ask Legan' }) as HTMLTextAreaElement
    await expect(box).toHaveFocus()
    await userEvent.type(box, 'Book the room')
    await expect(within(root).getByRole('button', { name: 'Send' })).toBeDisabled()
    box.setSelectionRange(5, 5)
    update({ conversation: true })
    await waitFor(() => expect(root.querySelectorAll('.as-msg').length).toBeGreaterThan(30))
    const after = await field(root) as HTMLTextAreaElement
    await expect([after.value, after.selectionStart]).toEqual(['Book the room', 5])
  },
}

export const ClosedWhileAsking: Story = {
  ...talking(() => scripted(), null, () => { update({ composerDrafts: { bot: 'Half a sentence ' } }); asking() }),
  name: 'Closed before it is known, and the text is still there',
  play: async () => {
    await userEvent.type(within(await panel()).getByRole('textbox', { name: 'Ask Legan' }), 'Book the room')
    await expect(getState().composerDrafts?.['bot']).toBe('Half a sentence\nBook the room')
    await userEvent.click(within(await panel()).getByRole('button', { name: 'Close agent' }))
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    await expect(getState().composerDrafts?.['bot']).toBe('Half a sentence\nBook the room')
    update({ conversation: true })
    await waitFor(async () => expect(await field(await press())).toHaveValue('Half a sentence\nBook the room'))
  },
}

export const KeepsBothTexts: Story = {
  ...talking(() => scripted(), null, () => { update({ composerDrafts: { bot: 'Half a sentence' } }); asking() }),
  name: 'Text typed before it is known goes once below the draft',
  play: async () => {
    await userEvent.type(within(await panel()).getByRole('textbox', { name: 'Ask Legan' }), 'Book the room')
    update({ conversation: true })
    await waitFor(async () => expect(await field(await panel())).toHaveValue('Half a sentence\nBook the room'))
  },
}

export const AskingThenOff: Story = {
  ...talking(() => scripted(), null, asking),
  name: 'Before it is known, then off',
  play: async () => {
    const box = within(await panel()).getByRole('textbox', { name: 'Ask Legan' }) as HTMLTextAreaElement
    await userEvent.type(box, 'Book the room')
    box.setSelectionRange(5, 5)
    update({ conversation: false })
    await waitFor(newChat)
    const after = within(await panel()).getByRole('textbox', { name: 'Ask Legan' }) as HTMLTextAreaElement
    await expect(after).toHaveFocus()
    await expect([after.value, after.selectionStart]).toEqual(['Book the room', 5])
    await expect(getState().composerDrafts?.['bot']).toBeUndefined()
  },
}

export const AskingThenPaused: Story = {
  ...talking(() => scripted(), null, () => {
    update(state => ({ settings: { ...state.settings, agent: { ...state.settings.agent, enabled: false } } }))
    asking()
  }),
  name: 'Before it is known, then off while Legan is paused',
  play: async () => {
    await userEvent.type(within(await panel()).getByRole('textbox', { name: 'Ask Legan' }), 'Book the room')
    update({ conversation: false })
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    await expect(getState().composerDrafts?.['bot']).toBe('Book the room')
  },
}

export const NoAnswer: Story = {
  ...talking(() => scripted(), null, asking),
  name: 'No answer in three seconds, and a late one changes nothing',
  play: async () => {
    await waitFor(newChat, { timeout: 8000 })
    update({ conversation: true })
    await new Promise(done => setTimeout(done, 300))
    await expect(within(await panel()).queryByRole('link', { name: 'Open Bot' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    await within(await press()).findByRole('link', { name: 'Open Bot' })
  },
}

export const TurnsOutOff: Story = {
  ...talking(() => scripted({ state: { account: 'story', on: false, until: null, answering: null } }), true, () => update({ composerDrafts: { bot: 'Book the room' } })),
  name: 'The conversation turns out to be off',
  play: async () => {
    await press()
    await waitFor(async () => expect(within(await panel()).getByRole('textbox', { name: 'Ask Legan' })).toHaveValue('Book the room'))
    await expect(getState().composerDrafts?.['bot']).toBeUndefined()
  },
}

export const OnAnIssue: Story = {
  ...talking(() => scripted(), true, () => update({ composerDrafts: { bot: 'Half a sentence' } }), '/issue/ADV-1'),
  name: 'An issue keeps its own chat, and the draft stays out of it',
  play: async () => {
    const root = await press()
    await expect(within(root).getByRole('textbox', { name: 'Ask Legan' })).toHaveValue('')
    await expect(within(root).queryByRole('link', { name: 'Open Bot' })).toBeNull()
    await expect(getState().composerDrafts?.['bot']).toBe('Half a sentence')
  },
}

export const SuggestedWords: Story = {
  ...talking(() => scripted(), true, () => update({ composerDrafts: { bot: 'Half a sentence' } })),
  name: 'Suggested words go below the draft',
  play: async () => {
    await screen.findByRole('button', { name: 'Agent' })
    actions.askLegan?.('Help me plan a new project', { type: 'team' })
    await waitFor(async () => expect(await field(await panel())).toHaveValue('Half a sentence\nHelp me plan a new project'))
  },
}

export const AskAboutText: Story = {
  ...talking(() => scripted(), true, () => update(state => ({
    composerDrafts: { bot: 'Half a sentence' },
    documents: [{ id: 'doc-menu', title: 'Menu notes', team: 'mkt', draft: false, owner: null, pinned: false, createdBy: 'legan', updatedAt: NOW.toISOString(), updatedBy: 'legan', body: [], project: null, issue: null }, ...state.documents],
  }))),
  name: 'Asking about text in a document opens a chat of its own',
  play: async () => {
    await expect(await field(await press())).toHaveValue('Half a sentence')
    actions.askLegan?.(undefined, { type: 'document', id: 'doc-menu', quote: { label: 'Menu notes', text: 'Three dishes without nuts' } })
    await waitFor(async () => expect(within(await panel()).getByRole('group', { name: 'Asking about' })).toHaveTextContent('Menu notes'))
    await expect(within(await panel()).getByRole('textbox', { name: 'Ask Legan' })).toHaveValue('')
    await expect(getState().composerDrafts?.['bot']).toBe('Half a sentence')
  },
}
