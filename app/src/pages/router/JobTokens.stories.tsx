import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentRun, AgentSession, Computer, Hub, RunChoice, TokenWeek } from '../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { hubCalls } from './hubCalls.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-tokens', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Jobs = typeof hubCalls.jobs
type Count = TokenWeek['rows'][number]

const ago = (minutes: number) => new Date(Date.parse(STORY_NOW) - minutes * 60_000).toISOString()
const computer = (id: string, name: string): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [],
})
const FLEET = [computer('laptop', 'Laptop'), computer('desktop', 'Desktop')]
const HUB: Hub = { id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [], callers: [] }

const choice: RunChoice = { kind: 'document', source: 'claude/mark/one', label: 't•••@k•••.com', reason: 'your_setting', computer: 'your_default' }
const SESSION: Omit<AgentSession, 'id' | 'title'> = { issue: null, document: null, project: null, agent: 'claude', createdAt: ago(3), activities: [], runs: [], plan: null, sessionId: null }
const job = (id: string, minutes: number, more: Partial<AgentRun> = {}): AgentRun => ({
  id, session: `ses-${id}`, requestId: null, issue: null, document: null, state: 'done', agent: 'claude', model: null, requestedModel: null, machine: 'laptop', requestedMachine: null, queuedReason: null, queuedCause: null,
  stopRequested: false, interrupted: false, lostWhile: null, sources: [], agentSessionId: `talk-${id}`, question: null, text: null, error: null, reason: null, files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0,
  createdAt: ago(minutes), claimedAt: ago(minutes), lostAt: null, endedAt: ago(minutes - 1), saving: false, notKept: false, choice, ...more,
})

const count = (day: number, machine: string, [agent, source, label]: readonly [Count['agent'], string, string | null], kind: Count['kind'], model: string | null, [fresh, cached, written, output]: [number, number, number, number], notCounted = 0): Count =>
  ({ day: `2026-12-${day}`, machine, agent, kind, source, label, model, fresh, cached, written, output, notCounted })
const CLAUDE = ['claude', 'claude/mark/one', 't•••@k•••.com'] as const
const CODEX = ['codex', 'codex/mark/one', 'd•••@s•••.com'] as const
const COUNTS: Count[] = [
  count(14, 'laptop', CLAUDE, 'document', 'claude-opus-5', [8256, 1684000, 34200, 12804]), count(14, 'laptop', CLAUDE, 'document', 'claude-haiku-4-5', [310, 0, 0, 90]),
  count(15, 'laptop', CLAUDE, 'chat', 'claude-sonnet-5', [4510, 127400, 24800, 3090]), count(16, 'desktop', CODEX, 'build', 'gpt-5-codex', [93200, 1201200, 0, 39100]), count(16, 'desktop', CODEX, 'test', null, [0, 0, 0, 0], 2),
  count(17, 'sold', ['claude', 'asrc_one', null], 'message', '', [1200, 0, 0, 800]), count(18, 'laptop', CLAUDE, 'factory_chat', null, [0, 0, 0, 0], 1),
]
const FIRST = '2026-12-02T09:00:00.000Z'
const weekly = (rows: Count[], first: string | null = FIRST): Jobs => async from => ({ from, first, rows: from === '2026-12-14' ? rows : [] })

const shows = ({ jobs = weekly(COUNTS), runs = [], computers = FLEET, hubs = [], joined = false }: { jobs?: Jobs; runs?: AgentRun[]; computers?: Computer[]; hubs?: Hub[]; joined?: boolean } = {}) => page('/router', {
  setup: () => update(s => ({ ...(joined && { workspace: { ...s.workspace, role: 'Member', isShared: true } }), computers, hubs, agentAccounts: [], agentRuns: runs, agentSessions: [...s.agentSessions, ...runs.map(run => ({ ...SESSION, id: run.session, title: `Report ${run.id}` }))] })),
  now: atClock(STORY_NOW),
  beforeEach: () => {
    const before = { ...hubCalls }
    Object.assign(hubCalls, { jobs, open: async () => false })
    return () => { Object.assign(hubCalls, before) }
  },
})

const section = async (canvasElement: HTMLElement) => {
  const found = await within(canvasElement).findByRole('region', { name: 'Tokens' })
  found.scrollIntoView({ block: 'start' })
  return within(found)
}
const table = async (canvasElement: HTMLElement) => {
  const found = await (await section(canvasElement)).findByRole('table', { name: /^Tokens/ })
  return [...found.querySelectorAll('tbody tr')].map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent).join(' | '))
}
const names = async (canvasElement: HTMLElement) => (await table(canvasElement)).map(row => row.split(' | ').slice(0, 2).join(' | '))
const group = async (canvasElement: HTMLElement, by: string) => {
  const tokens = await section(canvasElement)
  await userEvent.click(await tokens.findByRole('button', { name: /^Group tokens/ }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: by }))
  await tokens.findByRole('table', { name: `Tokens ${by.toLowerCase()}, Dec 14–20` })
}
const says = async (canvasElement: HTMLElement) => {
  const past = await within(canvasElement).findByRole('region', { name: 'What happened' })
  return [...past.querySelectorAll('.setlist-row')].map(row => row.textContent.replace(/^.*your default\./, '').trim())
}
const fits = async (canvasElement: HTMLElement) => {
  const body = canvasElement.querySelector('.s-panel')!
  await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
}

const WEEK = 'Week | 3,234,960'
const spent = (cached: number) => [{ model: 'claude-opus-5', fresh: 600, cached, written: 0, output: 31 }]

export const EachJob: Story = {
  ...shows({
    jobs: weekly(COUNTS, ago(60)),
    runs: [
      job('running', 1, { state: 'running', endedAt: null }), job('cached', 5, { tokens: spent(11_800) }), job('fresh', 9, { tokens: spent(0) }), job('lost', 20, { state: 'failed' }),
      ...Array.from({ length: 5 }, (_, i) => job(`old-${i + 1}`, 90 + i)),
    ],
  }),
  name: 'What happened, with the tokens of each job',
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect(await says(canvasElement)).toEqual(['RunningStop', '12,431 tokens, 11,800 of them from the cache.Done', '631 tokens.Done', 'Tokens not counted.Failed', ...Array(5).fill('Done')]))
    canvasElement.ownerDocument.querySelector('[aria-label="What happened"]')!.scrollIntoView({ block: 'start' })
  },
}

export const UnknownState: Story = {
  ...shows({ runs: [job('running', 1, { state: 'running', endedAt: null }), job('newer', 5, { state: 'newer_state' as never, tokens: spent(0) }), job('cached', 9, { tokens: spent(11_800) })] }),
  name: 'What happened, with a job in a state this page doesn’t know',
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect(await says(canvasElement)).toEqual(['RunningStop', '631 tokens.Unknown state', '12,431 tokens, 11,800 of them from the cache.Done']))
    canvasElement.ownerDocument.querySelector('[aria-label="What happened"]')!.scrollIntoView({ block: 'start' })
  },
}

export const WeekByDay: Story = {
  ...shows(),
  name: 'A week of jobs by day',
  play: async ({ canvasElement }) => {
    await expect(await table(canvasElement)).toEqual([
      'Mon, Dec 14 | 1,739,660 | 8,566 | 1,684,000 | 34,200 | 12,894', 'Tue, Dec 15 | 159,800 | 4,510 | 127,400 | 24,800 | 3,090', 'Wed, Dec 162 jobs not counted | 1,333,500 | 93,200 | 1,201,200 | 0 | 39,100',
      'Thu, Dec 17 | 2,000 | 1,200 | 0 | 0 | 800', `Fri, Dec 181 job not counted | ${Array(5).fill('–Not counted').join(' | ')}`, `${WEEK} | 107,476 | 3,012,600 | 59,000 | 55,884`,
    ])
    const tokens = await section(canvasElement)
    await expect(tokens.getByText('Tokens your jobs used, as each program reported them.')).toBeVisible()
    await expect(tokens.getByText('3 jobs not counted')).toBeVisible()
    await expect(tokens.getByText('No token count arrived for these jobs, so the totals leave them out.')).toBeVisible()
    await expect(tokens.queryByText(/Counting started|on the hub’s page|\$/)).toBeNull()
  },
}

export const Dark: Story = { ...shows(), name: 'A week of jobs in the dark', globals: { theme: 'dark' }, play: async ({ canvasElement }) => { await table(canvasElement) } }

const grouped = (by: string, rows: string[]): Story => ({
  ...shows(),
  name: `A week of jobs ${by.toLowerCase()}`,
  play: async ({ canvasElement }) => {
    await group(canvasElement, by)
    await expect(await names(canvasElement)).toEqual([...rows, WEEK])
  },
})
export const WeekByComputer: Story = grouped('By computer', ['Laptop1 job not counted | 1,899,460', 'Desktop2 jobs not counted | 1,333,500', 'A computer you removed | 2,000'])
export const WeekByWork: Story = grouped('By kind of work', ['Documents and decks | 1,739,660', 'Builds2 jobs not counted | 1,333,500', 'Issues, chats and tools | 159,800', 'Mail and Telegram | 2,000', 'Factory drafting1 job not counted | –Not counted'])
export const WeekByAccount: Story = grouped('By account', ['Claude Code, t•••@k•••.com1 job not counted | 1,899,460', 'Codex, d•••@s•••.com2 jobs not counted | 1,333,500', 'Account not named | 2,000'])
export const WeekByModel: Story = grouped('By model', ['claude-opus-5 | 1,739,260', 'gpt-5-codex | 1,333,500', 'claude-sonnet-5 | 159,800', 'Model not named3 jobs not counted | 2,000', 'claude-haiku-4-5 | 400'])

export const FirstWeek: Story = {
  ...shows({ jobs: weekly(COUNTS.slice(3), '2026-12-16T09:00:00.000Z'), hubs: [HUB] }),
  name: 'The week the counting began, with a hub',
  play: async ({ canvasElement }) => {
    await table(canvasElement)
    const tokens = await section(canvasElement)
    await expect(tokens.getByText('Counting started Dec 16')).toBeVisible()
    await expect(tokens.getByText('Earlier jobs aren’t in these numbers.')).toBeVisible()
    await expect(tokens.getByText(/Jobs through a hub are counted here and on the hub’s page\.$/)).toBeVisible()
    await expect(tokens.queryByRole('button', { name: /^Week/ })).toBeNull()
  },
}

export const JoinedWorkspace: Story = {
  ...shows({ hubs: [HUB], joined: true }),
  name: 'In a workspace of someone else the tokens speak of no hub page',
  play: async ({ canvasElement }) => {
    await table(canvasElement)
    await expect((await section(canvasElement)).getByText('Tokens your jobs used, as each program reported them.')).toBeVisible()
  },
}

export const OtherWeek: Story = {
  ...shows(),
  name: 'Another week, without jobs',
  play: async ({ canvasElement }) => {
    await table(canvasElement)
    const tokens = await section(canvasElement)
    await userEvent.click(tokens.getByRole('button', { name: 'Week: Dec 14–20' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Dec 7–13' }))
    await expect(await tokens.findByText('No jobs in the week of Dec 7')).toBeVisible()
  },
}

let ended = false
export const NothingYet: Story = {
  ...shows({ jobs: async from => ({ from, first: ended ? ago(1) : null, rows: ended ? [count(18, 'laptop', CLAUDE, 'chat', 'claude-opus-5', [600, 0, 0, 31])] : [] }) }),
  name: 'Nothing counted yet, until a job ends',
  play: async ({ canvasElement }) => {
    ended = false
    const tokens = await section(canvasElement)
    await expect(await tokens.findByText('No tokens counted yet')).toBeVisible()
    await expect(tokens.getByText('Counts show here when a job ends.')).toBeVisible()
    ended = true
    update({ agentRuns: [job('first', 2, { tokens: spent(0) })] })
    await expect(await names(canvasElement)).toEqual(['Fri, Dec 18 | 631'])
    ended = false
  },
}

export const Nothing: Story = {
  ...shows({ jobs: weekly([], null) }),
  name: 'Nothing counted yet',
}

let answers = false
export const Fails: Story = {
  ...shows({ jobs: async from => { if (!answers) throw new ApiError({ code: 'network', message: '', status: 0 }); return weekly(COUNTS)(from) } }),
  name: 'Tokens of jobs that don’t load say so, and Try again loads them',
  play: async ({ canvasElement }) => {
    answers = false
    const tokens = await section(canvasElement)
    await expect(await tokens.findByText('Couldn’t load the token counts')).toBeVisible()
    answers = true
    await userEvent.click(tokens.getByRole('button', { name: 'Try again' }))
    await expect((await names(canvasElement)).at(-1)).toBe(WEEK)
    answers = false
  },
}

const LONG = 'CatalogueProofreadingAndMultilingualDescriptionsForWholesaleCustomers'
export const LongNames: Story = {
  ...shows({
    jobs: weekly(COUNTS.map(row => ({ ...row, label: `${LONG} t•••@k•••.com`, model: row.model && `${LONG}/${row.model}`, cached: row.cached * 1000 }))),
    computers: [computer('laptop', `${LONG}AndNoSpaces`), computer('desktop', 'Design team laptop for the winter catalogue and the spring collection')],
  }),
  name: 'A week of jobs with long names and large numbers',
  play: async ({ canvasElement }) => {
    for (const by of ['By computer', 'By account', 'By model']) {
      await group(canvasElement, by)
      for (const cell of canvasElement.querySelectorAll('.dtable-td')) await expect(cell.scrollWidth, cell.textContent).toBeLessThanOrEqual(cell.clientWidth)
      await fits(canvasElement)
    }
  },
}

const phone = (id: string, title: string, ready: RegExp): Story => ({
  ...inFrame(id, 320, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => ready.test(found.querySelector('.s-page')?.textContent ?? ''))
    await fits(doc.body)
    for (const box of doc.querySelectorAll('.s-page :is(.setlist-control, .setlist-text, .dtable-td)')) await expect(box.getBoundingClientRect().right, box.textContent).toBeLessThanOrEqual(320)
  },
})
export const WeekOnAPhone: Story = phone('pages-router-tokens--week-by-account', 'A week of jobs on a phone', /Account not named/)
export const LongNamesOnAPhone: Story = phone('pages-router-tokens--long-names', 'A week of jobs with long names on a phone', /3 jobs not counted/)
export const EachJobOnAPhone: Story = phone('pages-router-tokens--each-job', 'The tokens of each job on a phone', /Tokens not counted/)
