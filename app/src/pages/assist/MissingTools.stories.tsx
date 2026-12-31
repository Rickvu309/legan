import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { demoComputer } from '../../lib/agent/computer.ts'
import { update, type AppState } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Missing tools',
  id: 'pages-missing-tools',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Chat = AppState['agentSessions'][number]

const now = atClock(STORY_NOW)
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const CHAT = 'ses_5d2f8g4m3c1p'
const NO_ANSWER = 'Legan couldn’t start sub-agents or read your other chats in this turn. Claude Code on “Desk” couldn’t reach Legan’s tools when the work began. Send your message again to try once more.'
const PLUGINS = 'Legan couldn’t start sub-agents or read your other chats in this turn. Claude Code on “Desk” has plugins that Legan can’t turn off, for example because a company set them. With those plugins it gets no tools of Legan. Choose another computer or agent.'
const OUTSIDE = 'Agents in this chat can’t start sub-agents or read your other chats, because it holds text from someone else and can use the web.'

const turnAt = (n: number, minutes: number, asked: string, answered: string, toolsOff?: string) => ({
  run: { id: `run-${n}`, state: 'done' as const, startedAt: ago(minutes), endedAt: ago(minutes - 2), agent: 'claude' as const, model: 'sonnet', ...(toolsOff && { toolsOff }) },
  activities: [
    { id: `ask-${n}`, runId: `run-${n}`, at: ago(minutes), type: 'prompt' as const, body: asked },
    { id: `end-${n}`, runId: `run-${n}`, at: ago(minutes - 2), type: 'response' as const, body: answered },
  ],
})

const withLine = (text: string, creator?: string) => () => {
  update(s => {
    const turns = [
      turnAt(1, 30, 'Compare the prices of the three suppliers.', 'I compared them one after the other. The second is the cheapest.', text),
      turnAt(2, 10, 'And which one delivers first?', 'The third, within two days.'),
    ]
    const chat: Chat = { id: CHAT, title: 'Prices of three suppliers', issue: null, document: null, project: null, createdAt: ago(30), seenAt: ago(1), agent: 'claude', sessionId: 'agent-1', plan: null, folder: 'work-suppliers', runs: turns.map(({ run }) => run), activities: turns.flatMap(({ activities }) => activities), creator: creator ?? s.session.me }
    return { subagentsHere: true, computer: { ...demoComputer(), ...s.computer, status: 'online' }, agentSessions: [chat, ...s.agentSessions] }
  })
  return `/work/${CHAT}`
}

export const NoAnswer: Story = {
  ...page('/work', { now, setup: withLine(NO_ANSWER) }),
  name: 'A turn says why it had no tools, and the next turn has them',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText(NO_ANSWER)).toBeVisible()
    await expect(c.getAllByText(/couldn’t start sub-agents/)).toHaveLength(1)
  },
}

export const NoAnswerDark: Story = { ...NoAnswer, name: 'A turn says why it had no tools, dark', globals: { theme: 'dark' } }

export const PluginsStay: Story = {
  ...page('/work', { now, setup: withLine(PLUGINS) }),
  name: 'A turn says that plugins of the computer kept the tools away',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText(PLUGINS)).toBeVisible() },
}

export const OutsideAndWeb: Story = {
  ...page('/work', { now, setup: withLine(OUTSIDE) }),
  name: 'A chat with text from someone else and the web says why it has no tools',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText(OUTSIDE)).toBeVisible() },
}

export const ChatOfAnother: Story = {
  ...page('/work', { now, setup: withLine(NO_ANSWER, 'somebody-else') }),
  name: 'The chat of another person has no line about their tools',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect((await c.findAllByText('The third, within two days.')).length).toBeGreaterThan(0)
    await expect(c.queryByText(NO_ANSWER)).toBeNull()
  },
}

export const NoAnswerOnAPhone: Story = {
  ...inFrame('pages-missing-tools--no-answer', 320, 'A turn that had no tools on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-missing-tools--no-answer', found => [...found.querySelectorAll('.ses-rerun')].some(line => line.textContent === NO_ANSWER))
    const text = [...doc.querySelectorAll('.ses-rerun')].find(found => found.textContent === NO_ANSWER)!
    await expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(320)
    await expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth)
  },
}
