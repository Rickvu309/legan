import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import type { AgentAccount, Computer, PlanWindow } from '../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { planCalls } from '../../lib/planWindows/planLeft.ts'

const meta = { title: 'Pages/Router plans', id: 'pages-router-left', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const at = (minutes: number) => new Date(Date.parse(STORY_NOW) + minutes * 60_000).toISOString()
const clock = (minutes: number) => new Date(at(minutes)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: at(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.358', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }], repos: [],
}
const CLAUDE: AgentAccount = { id: 'laptop-claude', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready', connectedAt: at(-9000), checkedAt: at(0), expiresAt: null }
const CODEX: AgentAccount = { ...CLAUDE, id: 'laptop-codex', agent: 'codex', method: 'chatgpt', plan: 'pro', label: 'd•••@s•••.com', source: 'codex/mark/one' }
const HOUR = 60
const DAY = 24 * HOUR
const left = (window: string, used: number, resets: number, reported: number): PlanWindow => ({ window, used, resetsAt: at(resets), reportedAt: at(reported) })

const shows = (windows: Record<string, PlanWindow[]>, accounts = [CLAUDE, CODEX], computer = LAPTOP): Story => page('/router', {
  setup: () => update({ computers: [computer], agentAccounts: accounts, agentRuns: [] }),
  now: atClock(STORY_NOW),
  beforeEach: () => {
    const before = planCalls.left
    planCalls.left = async () => ({ plans: Object.entries(windows).map(([source, of]) => ({ source, windows: of })) })
    return () => { planCalls.left = before }
  },
})
const lines = async (canvasElement: HTMLElement) => {
  const section = await within(canvasElement).findByRole('region', { name: 'My AI' })
  await within(section).findAllByText(/left/)
  return [...section.querySelectorAll('.pc-line')].map(line => line.textContent)
}

export const WhatIsLeft: Story = {
  ...shows({ [CLAUDE.source!]: [left('seven_day', 21, 3 * DAY, -10), left('five_hour', 38, 90, -10)], [CODEX.source!]: [left('seven_day', 4, 6 * DAY, -2)] }),
  play: async ({ canvasElement }) => {
    await expect(await lines(canvasElement)).toEqual([
      't•••@k•••.com on Laptop. Only you. Included in your Max plan.',
      `62% of the five-hour window left. Resets at ${clock(90)}. As of ${clock(-10)}.`,
      `79% of the weekly window left. Resets on Monday at ${clock(0)}. As of ${clock(-10)}.`,
      'd•••@s•••.com on Laptop. Only you. Included in your Pro plan.',
      `96% of the weekly window left. Resets on Thursday at ${clock(0)}. As of ${clock(-2)}.`,
    ])
  },
}

export const AnOldReport: Story = {
  name: 'What is left, from an old report',
  ...shows({ [CLAUDE.source!]: [left('five_hour', 38, -8 * HOUR, -12 * HOUR), left('seven_day', 21, 2 * DAY, -12 * HOUR)], [CODEX.source!]: [left('seven_day', 100, DAY, -3 * DAY)] }),
  play: async ({ canvasElement }) => {
    await expect((await lines(canvasElement)).filter(line => line.includes('left'))).toEqual([
      `The five-hour window has reset since the last report. It had 62% left as of yesterday at ${clock(-12 * HOUR)}.`,
      `79% of the weekly window left. Resets on Sunday at ${clock(0)}. As of yesterday at ${clock(-12 * HOUR)}.`,
      `0% of the weekly window left. Resets tomorrow at ${clock(0)}. As of Tuesday at ${clock(0)}.`,
    ])
  },
}

export const NotReported: Story = {
  name: 'What is left, not reported',
  ...shows({}, [{ ...CLAUDE, method: 'oauth_token', plan: null, label: 'Token set on this computer' }, CODEX]),
  play: async ({ canvasElement }) => {
    await expect((await lines(canvasElement)).filter(line => line.includes('left'))).toEqual(['What is left: not reported.', 'What is left: not reported.'])
  },
}

export const OnAPhone: Story = {
  ...inFrame('pages-router-left--what-is-left', 320, 'What is left on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-left--what-is-left', found => /62% of/.test(found.querySelector('.s-page')?.textContent ?? ''))
    const body = doc.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

export const GrokBuildHasNoShare: Story = {
  name: 'Grok Build shows no share of its plan',
  ...shows({ [CLAUDE.source!]: [left('five_hour', 38, 90, -10)], 'grok/mark/one': [left('five_hour', 0, 90, -10)] }, [CLAUDE, { ...CLAUDE, id: 'laptop-grok', agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account', source: 'grok/mark/one' }],
    { ...LAPTOP, os: 'Ubuntu 24.04', agents: [...LAPTOP.agents, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }),
  play: async ({ canvasElement }) => {
    await expect((await lines(canvasElement)).filter(line => /left/.test(line))).toEqual([`62% of the five-hour window left. Resets at ${clock(90)}. As of ${clock(-10)}.`])
    const row = within(canvasElement).getByText('Grok Build').closest<HTMLElement>('.setlist-row')!
    await expect(row).toHaveTextContent('grok.com account')
    await expect(row).not.toHaveTextContent(/left|reported|%/)
    await expect(within(row).queryByRole('progressbar')).toBeNull()
  },
}

export const ReturningToRouter: Story = {
  ...shows({}, [CLAUDE]),
  name: 'Router keeps the newest plan report when returning to the tab',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('What is left: not reported.')
    const page = canvasElement.ownerDocument
    const before = planCalls.left
    const earlier = Promise.withResolvers<Awaited<ReturnType<typeof planCalls.left>>>()
    try {
      planCalls.left = () => earlier.promise
      page.dispatchEvent(new Event('visibilitychange'))
      planCalls.left = async () => ({ plans: [{ source: CLAUDE.source!, windows: [left('five_hour', 80, 90, -1)] }] })
      page.dispatchEvent(new Event('visibilitychange'))
      await c.findByText(/^20% of the five-hour window left/)
      earlier.resolve({ plans: [] })
      await earlier.promise
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      await expect(c.getByText(/^20% of the five-hour window left/)).toBeVisible()
    } finally {
      planCalls.left = before
    }
  },
}
