import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, PlansLeft, TokenWeek } from '../../../../../shared/index.ts'
import { atClock } from '../../../design-system/testing/clock.ts'
import { pageMain } from '../../../design-system/testing/pageMain.ts'
import { planCalls } from '../../../lib/planWindows/planLeft.ts'
import { getRoute } from '../../../lib/router.ts'
import { inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { DESKTOP, LAPTOP, LONG, MINI, NOW, STUDIO, TEN, ago, at, dayOf, heading, jobs, linesWhole, list, part, run, type Shows } from './testing/hubDay.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-home', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const signIn = (machine: string, agent: 'claude' | 'codex', more: Partial<AgentAccount> = {}): AgentAccount => ({
  id: `${machine}-${agent}`, machine, agent, method: agent === 'claude' ? 'claude.ai' : 'chatgpt', plan: agent === 'claude' ? 'max' : 'pro', label: 'm•••@k•••.com', person: 'p1', source: `${agent}/mark/one`, state: 'ready', connectedAt: ago(9000), checkedAt: ago(1), expiresAt: null, ...more,
})
const SIGNED_IN = [signIn('laptop', 'claude'), signIn('desktop', 'claude'), signIn('desktop', 'codex'), signIn('studio', 'codex')]
const LEFT: PlansLeft = { plans: [
  { source: 'claude/mark/one', windows: [{ window: 'five_hour', used: 38, resetsAt: at(18, 16), reportedAt: ago(11) }, { window: 'seven_day', used: 29, resetsAt: at(21, 9), reportedAt: ago(11) }] },
  { source: 'codex/mark/one', windows: [{ window: '10080_minutes', used: 19, resetsAt: at(22, 14), reportedAt: ago(4) }] },
] }
const counted = (day: string, tokens: number): TokenWeek['rows'][number] => ({ day, machine: 'laptop', agent: 'claude', kind: 'document', source: 'claude/mark/one', label: 'm•••@k•••.com', model: 'claude-opus-5-6', fresh: tokens / 5, cached: tokens * 3 / 5, written: tokens / 10, output: tokens / 10, notCounted: 0 })
const TOKENS: TokenWeek = { from: '2026-12-14', first: '2026-12-02T09:00:00.000Z', rows: [counted('2026-12-14', 1_900_000), counted('2026-12-15', 3_400_000), counted('2026-12-16', 2_600_000), counted('2026-12-17', 4_100_000), counted('2026-12-18', 2_200_000)] }
const NOT_COUNTED: TokenWeek = { ...TOKENS, first: null, rows: [] }
const RUNS = [
  run('deck', 'claude/mark/one', 'document', { machine: 'laptop' }),
  run('login', 'codex/mark/one', 'build', { agent: 'codex', claimedAt: ago(11), createdAt: ago(13) }),
  run('call', 'claude/mark/one', 'chat', { machine: 'studio', state: 'done', createdAt: ago(40), endedAt: at(18, 13, 2) }),
  run('pricing', 'claude/mark/one', 'document', { machine: 'laptop', state: 'done', createdAt: ago(90), endedAt: at(18, 12, 20) }),
]

const shows = ({ calls, ...given }: Shows = {}, left: PlansLeft | null = LEFT) => {
  const [path, { setup, beforeEach }] = dayOf({ path: '/router', computers: [LAPTOP, DESKTOP, STUDIO], hubs: [], runs: RUNS, signedIn: SIGNED_IN, ...given, calls: { jobs: async () => TOKENS, ...calls } })
  return page(path, {
    setup, now: atClock(NOW),
    beforeEach: () => {
      const before = planCalls.left
      planCalls.left = async () => left
      const undo = beforeEach()
      return () => {
        undo()
        planCalls.left = before
      }
    },
  })
}

export const Mine: Story = {
  ...shows(),
  name: 'Computers without a hub: the scene shows them, their accounts and the place for a hub',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, '2 jobs are running')
    await waitFor(() => expect(list(canvasElement, 'Your computers')).toEqual(['LaptopUses Claude', 'DesktopUses ChatGPT', 'StudioOnline']))
    await waitFor(() => expect(list(canvasElement, 'Your AI accounts')).toEqual(['ClaudeMax subscription62% left at 1:20 PM', 'ChatGPTPro subscription81% left at 1:27 PM', 'Add an AI accountYour subscription, an API key or a local model.']))
    await expect(jobs(canvasElement, 'Running now')).toEqual(['Q3 board deckLaptop, document4 min', 'Login redirect loses the return addressDesktop, build11 min', 'Summary of the Friday callStudio, done1:02 PM', 'Pricing page, second draftLaptop, done12:20 PM'])
    await expect(await part(canvasElement, 'This week').findByText('14.2M')).toBeVisible()
    const main = within(await pageMain(canvasElement))
    await userEvent.click(main.getByRole('link', { name: 'Set up a hub' }))
    await waitFor(() => expect(getRoute().path).toBe('/router/hub'))
  },
}
export const MineView: Story = { ...shows(), name: 'Computers without a hub', play: async ({ canvasElement }) => { await heading(canvasElement, '2 jobs are running'); await linesWhole(canvasElement.ownerDocument, 0) } }
export const MineDark: Story = { ...shows(), globals: { theme: 'dark' } }
export const MineOnPhone: Story = inFrame('pages-router-home--mine-view', 390, 'Computers without a hub, on a phone')
export const Quiet: Story = {
  ...shows({ runs: RUNS.slice(2) }),
  name: 'Nothing runs: the newest jobs stand in the first column',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Ready for work')
    await expect(jobs(canvasElement, 'Latest jobs')).toHaveLength(2)
  },
}
export const OneComputer: Story = {
  ...shows({ computers: [LAPTOP], runs: [], signedIn: SIGNED_IN.slice(0, 1), calls: { jobs: async () => NOT_COUNTED } }),
  name: 'One computer and no job yet',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Ready for work')
    await expect(within(await pageMain(canvasElement)).getByRole('link', { name: 'Open Office' })).toBeVisible()
  },
}
export const WithoutHubs: Story = {
  ...shows({ computers: [LAPTOP, DESKTOP, STUDIO, MINI], calls: { open: async () => false } }),
  name: 'A workspace that can’t have a hub yet sees no place for one',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, '2 jobs are running')
    await waitFor(() => expect(list(canvasElement, 'Your computers')).toHaveLength(4))
    await expect(within(await pageMain(canvasElement)).queryByText('Set up a hub')).toBeNull()
  },
}
export const Many: Story = { ...shows({ computers: TEN }), name: 'Ten computers' }
export const LongNames: Story = { ...shows({ computers: LONG }), name: 'Long names' }
export const LongNamesOnPhone: Story = inFrame('pages-router-home--long-names', 360, 'Long names, on a phone')
export const Needs: Story = {
  ...shows({ signedIn: [signIn('laptop', 'claude', { state: 'signed_out' })], runs: [], computers: [{ ...LAPTOP, agents: LAPTOP.agents.map(agent => ({ ...agent, problem: 'signed_out' })) }, MINI], calls: { jobs: async () => NOT_COUNTED } }),
  name: 'Something needs you',
  play: async ({ canvasElement }) => { await heading(canvasElement, 'Sign in on Laptop') },
}
export const WithHub: Story = {
  ...shows({ computers: [DESKTOP, LAPTOP, STUDIO, MINI], hubs: undefined, runs: undefined }),
  name: 'With a hub, Home opens with the hub',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await waitFor(() => expect(list(canvasElement, 'Your other computers')).toHaveLength(3))
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open Laptop' }))
    await waitFor(() => expect(getRoute().raw).toBe('/router/hub/desktop?open=computer%3Alaptop'))
  },
}
export const WithHubView: Story = { ...shows({ computers: [DESKTOP, LAPTOP, STUDIO, MINI], hubs: undefined, runs: undefined }), name: 'Home with a hub' }
export const Nobody: Story = {
  ...shows({ computers: [], runs: [], signedIn: [] }),
  name: 'No computer yet: the scene shows what it will be',
  play: async ({ canvasElement }) => {
    await expect(await within(await pageMain(canvasElement)).findAllByRole('button', { name: 'Add computer' })).toHaveLength(1)
  },
}
export const NobodyDark: Story = { ...Nobody, globals: { theme: 'dark' }, name: 'No computer yet, dark' }
export const NobodyOnPhone: Story = inFrame('pages-router-home--nobody', 390, 'No computer yet, on a phone')
export const HubsUnknown: Story = { ...shows({ calls: { open: async () => { throw new Error('offline') } } }), name: 'The question about hubs fails', play: async ({ canvasElement }) => { await heading(canvasElement, '2 jobs are running') } }
