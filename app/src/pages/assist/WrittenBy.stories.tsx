import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import type { AgentSession, MessageWriter, SessionActivity } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Work, who wrote a message', id: 'pages-written-by', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

type Turn = { ask: string; by?: MessageWriter; files?: string[]; answer: string }

const MAIN = 'ses-main'
const SUB = 'ses-sub'
const TITLE = 'Lên kế hoạch cho chuyến công tác tại Đà Nẵng và so sánh ba báo giá khách sạn trước cuối tháng Giêng'
const TASK = 'Read the three hotel offers and compare the price of each night, breakfast and the cancellation terms.\n\nWrite a short table, then say which one you would take and why.'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()

const chat = (id: string, title: string, turns: readonly Turn[], fields: Partial<AgentSession> = {}): AgentSession => ({
  id, title, issue: null, document: null, project: null, creator: 'me', createdAt: at(0), seenAt: at(59), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: turns.map((_, i) => ({ id: `${id}-${i}`, state: 'done', startedAt: at(i * 5), claimedAt: at(i * 5), endedAt: at(i * 5 + 4), agent: 'claude', model: 'sonnet' })),
  activities: turns.flatMap(({ ask, by, files, answer }, i): SessionActivity[] => [
    { id: `${id}-${i}-ask`, runId: `${id}-${i}`, at: at(i * 5), type: 'prompt', body: ask, ...(by && { by }), ...(files && { files }) },
    { id: `${id}-${i}-end`, runId: `${id}-${i}`, at: at(i * 5 + 4), type: 'response', body: answer },
  ]),
  ...fields,
})

const main = chat(MAIN, TITLE, [
  { ask: 'Plan the trip and compare the three hotel offers.', answer: 'I started a sub-agent for the hotel offers, and I plan the days meanwhile.' },
  { ask: 'Your sub-agents are done. Go on with the person’s last request, with what they found.', by: { by: 'legan' }, answer: 'The plan is ready. The second hotel is the best offer: breakfast is included, and you can cancel until January 20.' },
])
const FROM_MAIN: MessageWriter = { by: 'agent', chat: MAIN }
const sub = chat(SUB, 'Compare the hotel offers', [
  { ask: TASK, by: FROM_MAIN, files: ['offers.pdf'], answer: 'I would take the second hotel.' },
  { ask: 'Add the price for a second guest.', by: FROM_MAIN, answer: 'A second guest costs 20 dollars more each night.' },
  { ask: 'Is there a gym?', answer: 'Yes, the second hotel has one.' },
])

const HELPER = { id: 'grant-helper', name: 'Claude Code' }
const helped = chat('ses-helped', 'Book the hotel in Da Nang', [
  { ask: '', answer: 'I compared the three offers.' },
  { ask: 'Take the second one, with breakfast.', by: { by: 'connection', agent: HELPER }, answer: 'I wrote the booking request for the second hotel, with breakfast.' },
])
const byConnection: AgentSession = {
  ...helped,
  runs: helped.runs.map((run, i) => (i === 0 ? { ...run, startedBy: HELPER } : run)),
  activities: helped.activities.flatMap((a, i): SessionActivity[] => (i === 0 ? [] : i === 1 ? [{ ...a, type: 'elicitation', body: 'Which hotel should I book?' }] : [a])),
}

const open = (id: string, ...sessions: AgentSession[]) => () => {
  update(s => ({ agentSessions: [...sessions.map(one => ({ ...one, creator: s.session.me })), ...s.agentSessions] }))
  return '/work/' + id
}

const bubbleOf = (root: ParentNode, text: string) => [...root.querySelectorAll<HTMLElement>('.as-bubble')].find(one => one.textContent.startsWith(text))

export const LeganContinued: Story = {
  ...page('/work', { setup: open(MAIN, main, sub) }),
  name: 'A turn that Legan started has no bubble',
  play: async ({ canvasElement }) => {
    const line = await within(canvasElement).findByText('Legan continued by itself.')
    await expect(line.closest('.as-bubble')).toBeNull()
    await expect(canvasElement.querySelectorAll('.as-sess-scroll .as-bubble')).toHaveLength(1)
    await expect(canvasElement.querySelector('.as-sess-scroll')).not.toHaveTextContent('Your sub-agents are done')
  },
}

export const FromAnotherChat: Story = {
  ...page('/work', { setup: open(SUB, main, sub) }),
  name: 'A message of an agent names its chat first',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(bubbleOf(canvasElement, 'Read the three')).toBeVisible())
    const [first, second] = [...canvasElement.querySelectorAll<HTMLElement>('.ses-written')]
    await expect(first).toHaveTextContent(new RegExp(`^Started by “${TITLE}”Read the three`))
    await expect(second).toHaveTextContent(new RegExp(`^From the chat “${TITLE}”Add the price`))
    await expect(within(first!).getByRole('link', { name: `“${TITLE}”` })).toHaveAttribute('href', expect.stringMatching(new RegExp(`/work/${MAIN}$`)))
    const own = bubbleOf(canvasElement, 'Is there a gym?')!
    await expect(own.parentElement!.outerHTML).toBe('<div class="ses-prompt "><div class="as-bubble">Is there a gym?</div></div>')
    const paint = (el: Element) => getComputedStyle(el).backgroundColor
    await expect(paint(own)).not.toBe(paint(bubbleOf(canvasElement, 'Read the three')!))
  },
}

export const FromAnotherChatDark: Story = { ...page('/work', { setup: open(SUB, main, sub) }), globals: { theme: 'dark' } }

export const FromAnotherChatOnAPhone: Story = {
  ...inFrame('pages-written-by--from-another-chat-dark', 320, 'A message of an agent on a phone'),
  name: 'A message of an agent on a phone shows its whole line',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-written-by--from-another-chat-dark', (found: Document) => found.querySelector('.ses-written'))
    for (const line of doc.querySelectorAll<HTMLElement>('.ses-written-from')) {
      await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth + 1)
      await expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
      await expect(line.getBoundingClientRect().height).toBeGreaterThan(20)
    }
  },
}

export const FromAChatWithoutALink: Story = {
  ...page('/work', { setup: open(SUB, sub) }),
  name: 'A message from a chat that this person cannot open has no link',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('.ses-written')).toHaveLength(2))
    const lines = [...canvasElement.querySelectorAll('.ses-written-from')].map(line => line.textContent)
    await expect(lines).toEqual(['Started by another chat', 'From another chat'])
    await expect(canvasElement.querySelector('.ses-written a')).toBeNull()
  },
}

export const FromAConnectedAgent: Story = {
  ...page('/work', { setup: open(byConnection.id, byConnection) }),
  name: 'Work that a connected agent started and answered names that agent',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Started by Claude Code, a connected agent.')).toBeVisible()
    await expect(canvasElement.querySelector('.ses-written')).toHaveTextContent(/^From Claude Code, a connected agentTake the second one/)
    await expect(canvasElement.querySelector('.as-sess-scroll')).not.toHaveTextContent('Legan continued by itself')
  },
}
