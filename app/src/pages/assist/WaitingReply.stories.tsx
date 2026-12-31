import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, RunState, SessionActivity } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Work, a message that waits', id: 'pages-waiting-reply', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'ses-trip'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()
const WORDS = 'Ưu tiên khách sạn gần ga, và đừng chọn chuyến bay trước bảy giờ sáng.'

function open(state: RunState, { reason, end }: { reason?: string | null; end?: Pick<SessionActivity, 'type' | 'signal' | 'body'> } = {}) {
  const session = (me: string): AgentSession => ({
    id: ID, title: 'Lên kế hoạch cho chuyến công tác tại Đà Nẵng', issue: null, document: null, project: null, creator: me, createdAt: at(0), seenAt: at(50), agent: 'claude', sessionId: ID, plan: null, folder: 'work-trip',
    runs: [
      { id: 'run-1', state: 'done', startedAt: at(0), claimedAt: at(0), endedAt: at(4), agent: 'claude', model: 'sonnet' },
      { id: 'wake-1', state, startedAt: at(12), ...(state !== 'queued' && { claimedAt: at(12) }), ...(end && { endedAt: at(14) }), agent: 'claude', model: 'sonnet' },
    ],
    activities: [
      { id: 'ask', runId: 'run-1', at: at(0), type: 'prompt', body: 'Plan the trip and compare the three hotel offers.' },
      { id: 'said', runId: 'run-1', at: at(4), type: 'response', body: 'I started sub-agents for the offers and the flights. I put the plan together when they are done.' },
      { id: 'wake', runId: 'wake-1', at: at(12), type: 'prompt', body: 'Your sub-agents are done.', by: { by: 'legan' } },
      ...(end ? [{ id: 'end', runId: 'wake-1', at: at(14), ...end }] : []),
    ],
  })
  const drafts: Record<string, string> = {}
  if (reason !== undefined) drafts[`session:${ID}:kept-req-1:unsent`] = JSON.stringify({ requestId: 'req-1', text: WORDS, quote: null, at: at(13), with: { past: 'wake-1', waited: true }, reason })
  return page('/work', { setup: () => {
    update(s => ({ agentSessions: [session(s.session.me)], composerDrafts: drafts }))
    return '/work/' + ID
  } })
}

export const Waits: Story = {
  ...open('running', { reason: 'waits' }),
  name: 'A message written while Legan goes on by itself waits',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Waits until Legan is done. Keep this page open.')).toBeVisible()
    await expect(c.getByText(WORDS)).toBeVisible()
    await expect(c.getByRole('button', { name: 'Discard' })).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Try again' })).toBeNull()
  },
}

export const DiscardByKeyboard: Story = {
  ...open('running', { reason: 'waits' }),
  name: 'Discard works by keyboard, and the keyboard goes on from the reply box',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const button = await c.findByRole('button', { name: 'Discard' })
    button.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.queryByText(WORDS)).toBeNull())
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Reply' })).toHaveFocus())
  },
}

export const WaitsDark: Story = { ...open('running', { reason: 'waits' }), name: 'A message that waits, dark', globals: { theme: 'dark' } }

export const WaitsOnAPhone: Story = {
  ...inFrame('pages-waiting-reply--waits-dark', 320, 'A message that waits on a phone'),
  name: 'On a phone the whole line can be read',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-waiting-reply--waits-dark', found => found.querySelector('.ses-prompt-note button'))
    for (const part of doc.querySelectorAll<HTMLElement>('.ses-prompt-note > *')) await expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
  },
}

export const SendOrStop: Story = {
  ...open('running'),
  name: 'The box shows Send once there is text, and Stop when it is empty',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const box = await c.findByRole('textbox', { name: 'Reply' })
    await expect(c.getByRole('button', { name: 'Stop responding' })).toBeVisible()
    await userEvent.type(box, 'Prefer the train')
    await expect(await c.findByRole('button', { name: 'Send' })).toBeEnabled()
    await userEvent.clear(box)
    await expect(await c.findByRole('button', { name: 'Stop responding' })).toBeVisible()
    await userEvent.type(box, 'Prefer the train')
  },
}

export const AsksInstead: Story = {
  ...open('waiting_input', { reason: 'waits', end: { type: 'elicitation', body: 'Should the hotel be near the station or near the beach?' } }),
  name: 'When that turn asks something, the message is not its answer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Not sent.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Edit reply' }))
    await expect(c.getByRole('textbox', { name: 'Reply' })).toHaveValue(WORDS)
  },
}

export const Stopped: Story = {
  ...open('stopped', { reason: 'stopped', end: { type: 'response', signal: 'stop', body: 'Stopped.' } }),
  name: 'After a stop the message is not sent, and can be sent again',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Not sent. You stopped it.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Discard' })).toBeVisible()
  },
}
