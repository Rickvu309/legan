import { useEffect, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { demoComputer } from '../../lib/agent/computer.ts'
import { update, type AppState } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Other chats',
  id: 'pages-other-chats',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Chat = AppState['agentSessions'][number]

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const now = atClock(STORY_NOW)

const chat = (id: string, title: string, minutes: number, asked: string, answered: string, chats?: string[]): Chat => ({
  id, title, issue: null, document: null, project: null, createdAt: ago(minutes), seenAt: ago(1), agent: 'claude', sessionId: id, plan: null, folder: `work-${id}`,
  runs: [{ id: `run-${id}`, state: 'done', startedAt: ago(minutes), endedAt: ago(minutes - 2), agent: 'claude', model: 'sonnet', ...(chats && { chats }) }],
  activities: [
    { id: `ask-${id}`, runId: `run-${id}`, at: ago(minutes), type: 'prompt', body: asked },
    { id: `end-${id}`, runId: `run-${id}`, at: ago(minutes - 2), type: 'response', body: answered },
  ],
})

const PRICES = 'ses_4c1e7f3k2a9b'
const OPEN = 'ses_4c1e9d8m1x5q'
const others = () => [
  chat(PRICES, 'Prices for the yearly plan', 300, 'Which price fits the yearly plan?', 'We settled on 96 dollars a year.'),
  chat('ses_4c1e2b6t8w4n', 'Price page copy', 420, 'Write the price page.', 'The page has three plans.'),
  chat('ses_4c1e5h7r3p2v', 'Launch letter to partners, with the dates of every country and the list of people to call first', 600, 'Draft the letter.', 'The letter is ready.'),
  chat('ses_4c1e8s6d4f1g', 'Refund rules', 700, 'How do refunds work?', 'Thirty days, no questions.'),
  chat('ses_4c1e3j9l7z6c', 'Support hours', 800, 'When is support open?', 'From nine to six.'),
]

const withChats = (read: () => string[] | undefined, to: string) => () => {
  update(s => ({
    subagentsHere: true,
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    agentSessions: [
      { ...chat(OPEN, 'Letter about the yearly plan', 10, `Write a letter about the new price. Use what we agreed in @chat-7f3k2a9b.`, 'The letter names 96 dollars a year and starts on 1 March.', read()), creator: s.session.me },
      ...others().map(one => ({ ...one, creator: s.session.me })), ...s.agentSessions,
    ],
  }))
  return to
}

const HERE = `/work/${OPEN}`
const list = () => screen.findByRole('listbox', { name: 'Chats' })

export const FindInReply: Story = {
  ...page('/work', { now, setup: withChats(() => [PRICES], HERE) }),
  name: '@ finds a chat for a reply',
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    await userEvent.type(box, 'Compare it with @price')
    const found = within(await list())
    await expect(found.getAllByRole('option').map(one => one.querySelector('.as-mention-title')!.textContent)).toEqual(['Prices for the yearly plan', 'Price page copy'])
  },
}

function CaretAtEnd({ label, children }: { label: string; children: ReactNode }) {
  useEffect(() => {
    let stop = false
    const look = () => {
      if (stop || document.querySelector('[role=listbox]')) return
      const field = document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)
      if (field) {
        field.focus()
        field.setSelectionRange(field.value.length, field.value.length)
        field.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', bubbles: true }))
      }
      setTimeout(look, 50)
    }
    look()
    return () => { stop = true }
  }, [label])
  return children
}

export const ListInReplyStill: Story = {
  ...page('/work', { now, setup: () => { const to = withChats(() => [PRICES], HERE)(); update(s => ({ composerDrafts: { ...s.composerDrafts, [`session:${OPEN}`]: 'Compare it with @price' } })); return to } }),
  name: '@ list of chats over a reply, still',
  decorators: [Story => <CaretAtEnd label="Reply"><Story /></CaretAtEnd>],
  play: async () => { await expect(within(await list()).getAllByRole('option')).toHaveLength(2) },
}

export const ListInNewChatStill: Story = {
  ...page('/work', { now, setup: () => { const to = withChats(() => undefined, '/work')(); update(s => ({ composerDrafts: { ...s.composerDrafts, work: 'Go on with @yearly' } })); return to } }),
  name: '@ list of chats over a new chat, still',
  decorators: [Story => <CaretAtEnd label="Message Legan"><Story /></CaretAtEnd>],
  play: async () => { await expect(within(await list()).getAllByRole('option')).toHaveLength(2) },
}

export const TakeInReply: Story = {
  ...page('/work', { now, setup: withChats(() => [PRICES], HERE) }),
  name: 'A chat taken from the @ list is named in the reply',
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    await userEvent.type(box, 'Compare it with @price')
    await list()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(box).toHaveValue('Compare it with @chat-2b6t8w4n '))
    await expect(screen.queryByRole('listbox')).toBeNull()
  },
}

export const FindInNewChat: Story = {
  ...page('/work', { now, setup: withChats(() => undefined, '/work') }),
  name: '@ finds a chat for a new chat',
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('textbox', { name: 'Message Legan' })
    await userEvent.type(box, 'Go on with @yearly')
    await expect(within(await list()).getAllByRole('option')).toHaveLength(2)
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(box).toHaveValue('Go on with @chat-7f3k2a9b '))
  },
}

export const TwoWithOneTitle: Story = {
  ...page('/work', { now, setup: () => { const to = withChats(() => undefined, HERE)(); update(s => ({ agentSessions: s.agentSessions.map(one => (one.title === 'Price page copy' ? { ...one, title: 'Prices for the yearly plan' } : one)), composerDrafts: { ...s.composerDrafts, [`session:${OPEN}`]: 'Compare it with @price' } })); return to } }),
  name: '@ list with two chats of one title, still',
  decorators: [Story => <CaretAtEnd label="Reply"><Story /></CaretAtEnd>],
  play: async () => {
    const texts = within(await list()).getAllByRole('option').map(one => one.textContent)
    await expect(texts).toHaveLength(2)
    await expect(new Set(texts.map(text => text.split('@')[0])).size).toBe(2)
  },
}

export const NoListWhileOff: Story = {
  ...page('/work', { now, setup: () => { const to = withChats(() => undefined, HERE)(); update({ subagentsHere: false }); return to } }),
  name: '@ finds nothing while the workspace has no chats for agents',
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    await userEvent.type(box, 'Compare it with @price')
    await expect(screen.queryByRole('listbox')).toBeNull()
  },
}

const line = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('group', { name: 'Chats Legan read' }))

export const ReadOne: Story = {
  ...page('/work', { now, setup: withChats(() => [PRICES], HERE) }),
  name: 'A chat Legan read is a link',
  play: async ({ canvasElement }) => {
    const link = (await line(canvasElement)).getByRole('link', { name: 'Prices for the yearly plan' })
    await expect(link.getAttribute('href')).toContain(`/work/${PRICES}`)
  },
}

export const ReadMany: Story = {
  ...page('/work', { now, setup: withChats(() => others().map(one => one.id), HERE) }),
  name: 'Five chats Legan read, the last two in a menu',
  play: async ({ canvasElement }) => {
    const read = await line(canvasElement)
    await expect(read.getAllByRole('link')).toHaveLength(3)
    await userEvent.click(read.getByRole('button', { name: '2 more chats' }))
    await expect(within(await screen.findByRole('menu', { name: '2 more chats' })).getAllByRole('menuitem')).toHaveLength(2)
  },
}

export const ReadSomeDeleted: Story = {
  ...page('/work', { now, setup: withChats(() => [PRICES, 'ses_gone'], HERE) }),
  name: 'Two chats Legan read, one of them deleted now',
  play: async ({ canvasElement }) => {
    const read = await line(canvasElement)
    await expect(read.getAllByRole('link')).toHaveLength(1)
    await expect(read.getByText('and one that is deleted now')).toBeVisible()
  },
}

export const ReadDeleted: Story = {
  ...page('/work', { now, setup: withChats(() => ['ses_gone'], HERE) }),
  name: 'A chat Legan read is deleted now',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Read a chat that is deleted now.')).toBeVisible()
  },
}

const saying = (asked: string, answered: string) => () => {
  const to = withChats(() => undefined, HERE)()
  update(s => ({ agentSessions: s.agentSessions.map(one => (one.id === OPEN ? { ...one, activities: one.activities.map(a => ({ ...a, body: a.type === 'prompt' ? asked : answered })) } : one)) }))
  return to
}
const LONG = 'Launch letter to partners, with the dates of every country and the list of people to call first'

async function iconBesideTitle(link: Element) {
  const start = link.querySelector('.as-record-start')!
  const letter = link.ownerDocument.createRange()
  letter.setStart(start.lastChild!, 0)
  letter.setEnd(start.lastChild!, 1)
  const first = letter.getBoundingClientRect()
  const icon = link.querySelector('.ico')!.getBoundingClientRect()
  await expect(icon.top >= first.top && icon.bottom <= first.bottom).toBe(true)
  await expect(Math.round(first.left - icon.right)).toBe(4)
}

export const NamedInText: Story = {
  ...page('/work', { now, setup: saying('Compare @chat-7f3k2a9b with @chat-5h7r3p2v, then ask @chat-support about REQ-12.', '**Two sources:** the price is in @chat-7f3k2a9b.\n\n- The dates are in @chat-5h7r3p2v.\n- `@chat-7f3k2a9b` is its short name.') }),
  name: 'A chat named in a message or an answer shows its title and opens it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const links = await c.findAllByRole('link', { name: 'Prices for the yearly plan' })
    await expect(links).toHaveLength(2)
    for (const link of links) {
      await expect(link.getAttribute('href')).toContain(`/work/${PRICES}`)
      await iconBesideTitle(link)
    }
    await expect(c.getAllByRole('link', { name: LONG })).toHaveLength(2)
    await expect(c.getByText(/then ask @chat-support about/)).toBeVisible()
    await expect(c.getByText('@chat-7f3k2a9b').tagName).toBe('CODE')
  },
}

export const NamedInTextDark: Story = { ...NamedInText, name: 'A chat named in a message or an answer, dark', globals: { theme: 'dark' } }

export const NamedButNotHere: Story = {
  ...page('/work', { now, setup: saying('Use what we agreed in @chat-1m2n3p4q.', 'The price is 96 dollars a year.') }),
  name: 'A named chat that the page does not have is another chat, without a link',
  play: async ({ canvasElement }) => {
    const named = await within(canvasElement).findByText('another chat')
    await expect(named.closest('a')).toBeNull()
    await expect(named).toHaveAttribute('title', '@chat-1m2n3p4q')
  },
}

export const NamedWhileOff: Story = {
  ...page('/work', { now, setup: () => { const to = saying('Use what we agreed in @chat-7f3k2a9b.', 'The price is 96 dollars a year.')(); update({ subagentsHere: false }); return to } }),
  name: 'While the workspace has no chats for agents, a message stays as it was written',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Use what we agreed in @chat-7f3k2a9b.')).toBeVisible()
  },
}

export const NamedInTheList: Story = {
  ...page('/work', { now, setup: saying('Compare the two.', 'The price is in @chat-7f3k2a9b. The date is in @chat-1m2n3p4q.') }),
  name: 'The list of chats shows the title of a named chat',
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('navigation', { name: 'Chats' }))
    await expect(await list.findByText('The price is in Prices for the yearly plan. The date is in another chat.')).toBeVisible()
  },
}

export const NamedInTextOnAPhone: Story = {
  ...inFrame('pages-other-chats--named-in-text', 320, 'A chat with a long title in a message on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-other-chats--named-in-text', found => found.querySelectorAll('.as-record.is-chat').length === 4)
    for (const link of doc.querySelectorAll('.as-record.is-chat')) {
      const lines = [...link.getClientRects()]
      await expect(Math.max(...lines.map(line => line.right))).toBeLessThanOrEqual(320)
      await iconBesideTitle(link)
      if (!/^[,.]/.test(link.nextSibling?.textContent ?? '')) continue
      const after = doc.createRange()
      after.setStart(link.nextSibling!, 0)
      after.setEnd(link.nextSibling!, 1)
      await expect(Math.abs(after.getBoundingClientRect().bottom - lines.at(-1)!.bottom)).toBeLessThan(8)
    }
  },
}
