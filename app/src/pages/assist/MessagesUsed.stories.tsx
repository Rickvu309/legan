import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, SubagentsChat } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { scriptRuns } from './replies.ts'
import { subagentCalls } from './subagentsRead.ts'

const meta = { title: 'Pages/Work, a request that used its messages', id: 'pages-messages-used', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'ses-trip'
const NOTICE = 'Messages to other chats'
const WORDS = 'Go on. You may send more messages to other chats.'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()

const session = (creator: string): AgentSession => ({
  id: ID, title: 'Lên kế hoạch cho chuyến công tác tại Đà Nẵng', issue: null, document: null, project: null, creator, createdAt: at(0), seenAt: at(50), agent: 'claude', sessionId: ID, plan: null, folder: 'work-' + ID,
  runs: [{ id: 'run-1', state: 'done', startedAt: at(0), claimedAt: at(0), endedAt: at(9), agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: 'ask', runId: 'run-1', at: at(0), type: 'prompt', body: 'Ask each of my hotel chats for its best offer and compare them.' },
    { id: 'step', runId: 'run-1', at: at(3), type: 'action', action: { tool: 'mcp__legan__message_chat', label: 'Asked “Hotel Sông Hàn”', detail: '', state: 'done' } },
    { id: 'end', runId: 'run-1', at: at(9), type: 'response', body: 'I have the offers of 20 hotels. Four chats are still open.' },
  ],
})

let sent: unknown[] = []

function open(answer: SubagentsChat = { messagesUsed: { run: 'run-1', messages: 20 } }) {
  return page('/work', {
    beforeEach: () => {
      const before = { ...subagentCalls }
      sent = []
      subagentCalls.read = async () => answer
      const start = async (input: { message?: string | null }) => {
        sent.push(input.message)
        return { id: 'run-2', state: 'queued' }
      }
      scriptRuns({ start, stop: start, answer: start, rerun: start } as unknown as Parameters<typeof scriptRuns>[0])
      return () => {
        Object.assign(subagentCalls, before)
        scriptRuns(null)
      }
    },
    setup: () => {
      update(s => ({ subagentsHere: true, agentSessions: [session(s.session.me)] }))
      return '/work/' + ID
    },
  })
}

const notice = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: NOTICE }))
const isGone = (canvasElement: HTMLElement) => waitFor(() => expect(within(canvasElement).queryByRole('region', { name: NOTICE })).toBeNull())

export const GoOn: Story = {
  ...open(),
  name: 'A request that used its messages says so, and Go on sends the person’s message once',
  play: async ({ canvasElement }) => {
    const c = await notice(canvasElement)
    await expect(c.getByText('This request has used its 20 messages to other chats. Let Legan go on if it isn’t done yet.')).toBeVisible()
    await userEvent.dblClick(c.getByRole('button', { name: 'Go on' }))
    await isGone(canvasElement)
    await expect((await within(canvasElement).findAllByText(WORDS)).at(-1)).toBeVisible()
    await waitFor(() => expect(sent).toEqual([WORDS]))
  },
}

export const Still: Story = { ...open(), name: 'A request that used its messages, still' }

export const Dark: Story = { ...open(), name: 'A request that used its messages, dark', globals: { theme: 'dark' } }

export const ByKeyboard: Story = {
  ...open(),
  name: 'Go on by keyboard, and the keyboard goes on from the reply box',
  play: async ({ canvasElement }) => {
    (await notice(canvasElement)).getByRole('button', { name: 'Go on' }).focus()
    await userEvent.keyboard('{Enter}')
    await isGone(canvasElement)
    await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: 'Reply' })).toHaveFocus())
  },
}

export const OfAnEarlierTurn: Story = {
  ...open({ messagesUsed: { run: 'run-0', messages: 20 } }),
  name: 'What was counted for an earlier turn is not shown',
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(/^I have the offers of 20 hotels/)).at(-1)).toBeVisible()
    await expect(within(canvasElement).queryByRole('region', { name: NOTICE })).toBeNull()
  },
}

export const OnAPhone: Story = {
  ...inFrame('pages-messages-used--dark', 320, 'A request that used its messages on a phone'),
  name: 'On a phone the sentence and the button can be read whole',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-messages-used--dark', found => found.querySelector(`[aria-label="${NOTICE}"] button`))
    for (const part of doc.querySelectorAll<HTMLElement>(`[aria-label="${NOTICE}"] :is(p, button)`)) await expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
  },
}
