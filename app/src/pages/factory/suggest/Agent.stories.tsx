import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, Block, FactorySuggestion, SessionActivity, SuggestedChange } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

const meta = {
  title: 'Pages/Factory',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type RunState = AgentSession['runs'][number]['state']

const PROJECT = 'invoices'
const PATH = '/requirement/REQ-1'
const SESSION = 'ses-factory-agent'
const RUN = 'run-factory-agent'
const now = atClock(STORY_NOW)
const at = (second: number) => new Date(Date.parse(STORY_NOW) - 120_000 + second * 1000).toISOString()

const step = (n: number, tool: string, label: string, state: 'active' | 'done' | 'failed' = 'done'): SessionActivity => ({ id: `${RUN}:s${n}`, runId: RUN, at: at(n), type: 'action', action: { tool: `mcp__legan__${tool}`, label, detail: '', state } })
const said = (n: number, body: string): SessionActivity => ({ id: `${RUN}:t${n}`, runId: RUN, at: at(n), type: 'thought', body })
const ended = (more: Partial<SessionActivity>): SessionActivity => ({ id: `${RUN}-end`, runId: RUN, at: at(40), type: 'response', body: '', ...more })

const READ = [said(1, 'I’ll read the requirement and what is linked to it first.'), step(2, 'read_record', 'Read REQ-1'), step(3, 'read_record', 'Read BP-1')]
const WORKED = [...READ, step(9, 'suggest_text', 'Suggested changes to REQ-1')]

const para = (id: string, text: string): Block => ({ id, type: 'p', text })
const open = { state: 'open', decidedAt: null } as const
const requirement = () => getState().requirements!.find(r => r.key === 'REQ-1')!

const changes = (): SuggestedChange[] => {
  const { body, criteria, title } = requirement()
  const first = body[0] as Extract<Block, { type: 'p' }>
  return [
    { ...open, id: 'chg-title', part: 'title', before: title, after: 'Remind clients three days before an invoice is due' },
    { ...open, id: 'chg-edit', part: 'body', before: first, after: { ...first, text: 'Finance writes to every client by hand today, and forgets about one in ten.' }, follows: null },
    { ...open, id: 'chg-new', part: 'body', before: null, after: para('blk-new', 'A client who has already paid hears nothing.'), follows: first.id },
    { ...open, id: 'chg-criterion', part: 'criteria', before: null, after: { id: 'crt-new', text: 'No reminder goes out for an invoice that is paid.' }, follows: criteria.at(-1)?.id ?? null },
  ]
}

const suggestion = (id: string, more: Partial<FactorySuggestion>): FactorySuggestion => ({ id, project: PROJECT, session: SESSION, run: RUN, kind: 'requirement', of: null, why: 'Finance asked for it in December.', state: 'open', changes: [], record: null, made: null, at: at(9), updatedAt: at(9), decidedAt: null, ...more })

const toRequirement = () => suggestion('sug-text', { of: requirement().id, changes: changes() })
const orders = () => ['Pick the invoices that are due in three days', 'Send one reminder for each invoice', 'Run the job once a night'].map((title, i) => suggestion(`sug-order-${i}`, {
  kind: 'workOrder', at: at(10 + i),
  record: { title, body: [para('a', 'Add the query and its test. Send nothing yet.')], criteria: [{ id: 'c1', text: 'An invoice due in three days is picked once.' }], blueprint: 'bpr-1', outOfScope: 'The email template.', blockedBy: i ? [`sug-order-${i - 1}`] : [] },
}))

type Setup = { state?: RunState; activities?: SessionActivity[]; ask?: string; suggestions?: () => FactorySuggestion[]; run?: Partial<AgentSession['runs'][number]>; path?: string; also?: () => void }

const chat = ({ state = 'done', activities = [], ask = 'Draft this requirement. Use what finance told us in December.', suggestions = () => [], run = {}, path = PATH, also }: Setup) => () => {
  const session: AgentSession = {
    id: SESSION, issue: null, document: null, documents: [], project: PROJECT, title: 'Draft the reminder requirement', creator: getState().session.me, createdAt: at(0), seenAt: at(60), agent: 'claude', sessionId: SESSION, plan: null,
    runs: [{ id: RUN, state, startedAt: at(0), claimedAt: at(1), agent: 'claude', model: 'opus', ...(state !== 'running' && state !== 'queued' && { endedAt: at(40) }), ...run }],
    activities: [{ id: `${RUN}-ask`, runId: RUN, at: at(0), type: 'prompt', body: ask }, ...activities],
  }
  update(s => ({ agentSessions: [session, ...s.agentSessions], factorySuggestions: suggestions(), agentPanel: { key: 'panel-factory', path, session: SESSION, issue: null, project: PROJECT, sources: [] } as NonNullable<ReturnType<typeof getState>['agentPanel']> }))
  also?.()
  return path
}

const panel = async () => within(await screen.findByRole('complementary', { name: 'Agent' }))
const box = async () => within(await (await panel()).findByRole('region', { name: 'Suggestions in this chat' }))

const story = (name: string, setup: Setup, play: Story['play']): Story => ({ ...page(setup.path ?? PATH, { now, setup: chat(setup) }), name, ...(play && { play }) })

const ANSWER = 'I suggested a clearer first paragraph for REQ-1, a rule for paid invoices and a criterion you can check. REQ-1 doesn’t say if a client can turn reminders off. Decide that before BP-1 is approved again.'

export const FactoryAgentThinking: Story = story('Factory agent, thinking', { state: 'running' }, async () => {
  const root = await panel()
  await expect(await root.findByRole('button', { name: 'Stop responding' })).toBeVisible()
  await expect(root.getByText('Remind clients before an invoice is due')).toBeVisible()
})

export const FactoryAgentReading: Story = story('Factory agent, reading, each step is a quiet line that opens the record', { state: 'running', activities: [...READ, step(5, 'suggest_text', 'Writing a suggestion', 'active')] }, async () => {
  const root = await panel()
  const steps = within(await root.findByRole('list', { name: 'Steps' }))
  await expect(steps.getAllByRole('listitem')).toHaveLength(2)
  await userEvent.click(steps.getByRole('link', { name: /Reminder/ }))
  await waitFor(() => expect(location.href).toContain('BP-1'))
  await expect((await panel()).getByRole('button', { name: 'Stop responding' })).toBeVisible()
})

export const FactoryAgentAsking: Story = story('Factory agent, asking, with answers to pick', { state: 'waiting_input', activities: [...READ, ended({ type: 'elicitation', body: 'Can a client turn reminders off?', choices: ['Yes, on their own page', 'No, only finance can', 'Leave it out for now'] })] }, async () => {
  const answers = within(await (await panel()).findByRole('group', { name: 'Answers' }))
  await expect(answers.getAllByRole('button').map(button => button.textContent)).toEqual(['Yes, on their own page', 'No, only finance can', 'Leave it out for now', 'You decide'])
})

export const FactoryAgentSuggesting: Story = story('Factory agent, suggestions wait above the composer', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement(), ...orders()] }, async () => {
  const waiting = await box()
  await expect(waiting.getByText('7 suggestions in this chat')).toBeVisible()
  await expect(waiting.getAllByRole('listitem')).toHaveLength(4)
  const answer = await (await panel()).findByText(/a clearer first paragraph for/)
  await expect(within(answer).getAllByRole('link', { name: 'Remind clients before an invoice is due' })[0]).toBeVisible()
  await expect(requirement().title).toBe('Remind clients before an invoice is due')
})

export const FactoryAgentSuggestingDark: Story = { ...FactoryAgentSuggesting, name: 'Factory agent, suggestions wait above the composer, dark', globals: { theme: 'dark' } }

export const FactoryAgentAcceptOne: Story = story('Factory agent, accepting one record leaves the others', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement(), ...orders()] }, async () => {
  const waiting = await box()
  await userEvent.click(waiting.getByRole('button', { name: 'Accept 4 changes to Remind clients before an invoice is due' }))
  await waitFor(() => expect(requirement().title).toBe('Remind clients three days before an invoice is due'))
  await expect(requirement().criteria.at(-1)?.text).toBe('No reminder goes out for an invoice that is paid.')
  await expect(await waiting.findByText('3 suggestions in this chat')).toBeVisible()
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(async () => expect((await box()).getByText('7 suggestions in this chat')).toBeVisible())
  await expect(requirement().title).toBe('Remind clients before an invoice is due')
})

export const FactoryAgentRejectAll: Story = story('Factory agent, reject all says what it covers and changes nothing', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement(), ...orders()] }, async () => {
  const before = JSON.stringify([getState().requirements, getState().workOrders])
  await userEvent.click((await box()).getByRole('button', { name: 'Reject all 7 suggestions in this chat' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Suggestions in this chat' })).toBeNull())
  await expect(JSON.stringify([getState().requirements, getState().workOrders])).toBe(before)
})

export const FactoryAgentStale: Story = story('Factory agent, an edit made since is never overwritten', {
  activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement()], also: () => {
    const { id, body } = requirement()
    patch('requirements', id, { body: [{ ...body[0], text: 'I wrote this after the agent did.' } as Block, ...body.slice(1)] })
  },
}, async () => {
  const waiting = await box()
  await expect(waiting.getByText('1 of 4 outdated')).toBeVisible()
  await userEvent.click(waiting.getByRole('button', { name: 'Accept all 4 suggestions in this chat' }))
  await expect(await waiting.findByText('1 change wasn’t accepted, because you edited that text since.')).toBeVisible()
  await expect(waiting.queryByRole('button', { name: /^Accept/ })).toBeNull()
  await expect(requirement().body[0]).toMatchObject({ text: 'I wrote this after the agent did.' })
})

export const FactoryAgentNewRecord: Story = story('Factory agent, a new work order can be read before it is created', { activities: [...WORKED, ended({ body: 'I cut the blueprint into three work orders.' })], suggestions: orders }, async () => {
  const waiting = await box()
  await userEvent.click(waiting.getByRole('button', { name: 'Open new work order Send one reminder for each invoice' }))
  const dialog = within(await screen.findByRole('dialog', { name: /New work order/ }))
  await waitFor(() => expect(dialog.getByText('Pick the invoices that are due in three days')).toBeVisible())
  const count = getState().workOrders!.length
  await userEvent.click(dialog.getByRole('button', { name: 'Create work order' }))
  await waitFor(() => expect(getState().workOrders).toHaveLength(count + 1))
})

export const FactoryAgentNothing: Story = story('Factory agent, nothing to suggest', { activities: [...READ, ended({ body: 'REQ-1 already says who it is for, what should happen and how to check it. I have nothing to change.' })] }, async () => {
  const root = await panel()
  await expect(await root.findByText(/I have nothing to change/)).toBeVisible()
  await expect(root.queryByRole('region', { name: 'Suggestions in this chat' })).toBeNull()
})

export const FactoryAgentSameTitle: Story = story('Factory agent, two records with one title are told apart', { activities: [...READ, ended({ body: 'REQ-1 repeats REQ-2.' })], also: () => patch('requirements', getState().requirements!.find(r => r.key === 'REQ-2')!.id, { title: requirement().title }) }, async () => {
  const root = await panel()
  await expect(await root.findByRole('link', { name: 'REQ-1 Remind clients before an invoice is due' })).toBeVisible()
  await expect(root.getByRole('link', { name: 'REQ-2 Remind clients before an invoice is due' })).toBeVisible()
})

export const FactoryAgentStopped: Story = story('Factory agent, stopped, keeps what it suggested', { state: 'stopped', activities: [...WORKED, ended({ signal: 'stop', body: 'Stopped before finishing.' })], suggestions: () => [toRequirement()] }, async () => {
  await expect(await (await panel()).findByRole('button', { name: 'Continue' })).toBeVisible()
  await expect((await box()).getByText('4 suggestions in this chat')).toBeVisible()
})

export const FactoryAgentFailed: Story = story('Factory agent, failed', { state: 'failed', activities: [...READ, ended({ type: 'error', body: 'Claude Code is signed out on this computer. Sign in to it there, then try again.' })], run: { error: 'Claude Code is signed out on this computer.' } }, async () => {
  await expect(await (await panel()).findByRole('button', { name: 'Try again' })).toBeVisible()
})

const queued = (queuedCause: string, queuedReason: string): Setup => ({ state: 'queued', also: () => update({ agentRuns: [{ id: RUN, session: SESSION, state: 'queued', agent: 'claude', queuedCause, queuedReason } as unknown as NonNullable<ReturnType<typeof getState>['agentRuns']>[number]] }) })

export const FactoryAgentOffline: Story = story('Factory agent, its computer is offline', queued('all_offline', 'None of your computers is online. Wake one up, or run the command from Settings, Computers on it again, and the work begins.'), async () => {
  await expect(await (await panel()).findByText('Waiting for a computer to come online')).toBeVisible()
})

export const FactoryAgentNoComputer: Story = story('Factory agent, no computer connected', queued('no_computer', 'No computer is connected yet. Connect one in Settings, Computers, and the work begins.'), async () => {
  await expect(await (await panel()).findByRole('button', { name: 'Connect a computer' })).toBeVisible()
})

const LONG = 'Nhắc khách hàng ba ngày trước khi hóa đơn đến hạn, kể cả khi khách hàng có nhiều hóa đơn đến hạn trong cùng một tuần làm việc'

export const FactoryAgentLongText: Story = story('Factory agent, long Vietnamese names', {
  activities: [...WORKED, ended({ body: 'REQ-1 và BP-1 đã rõ. Tôi đề xuất bốn thay đổi.' })], suggestions: () => [toRequirement(), ...orders().map(item => ({ ...item, record: { ...item.record!, title: LONG } }))], also: () => patch('requirements', requirement().id, { title: LONG }),
}, async () => {
  const root = await screen.findByRole('complementary', { name: 'Agent' })
  await within(root).findByRole('region', { name: 'Suggestions in this chat' })
  await expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
})

export const FactoryAgentStarts: Story = {
  ...page('/blueprint/BP-1', { now }),
  name: 'Factory agent, starting points fit the open page',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const root = await panel()
    await expect(await root.findByRole('button', { name: 'Check it against its requirements' })).toBeVisible()
    await userEvent.click(root.getByRole('button', { name: 'Cut it into work orders' }))
    await expect(root.getByRole('textbox')).toHaveValue('Cut this blueprint into work orders.')
    navigate(PATH)
    await expect(await (await panel()).findByRole('button', { name: 'Suggest a blueprint for it' })).toBeVisible()
  },
}

export const FactoryAgentMention: Story = {
  ...page(PATH, { now }),
  name: 'Factory agent, @ finds records of this project',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const field = await (await panel()).findByRole('textbox')
    await userEvent.type(field, 'Does this fit @rem')
    const list = within(await screen.findByRole('listbox', { name: 'Records' }))
    await expect(list.getAllByRole('option').length).toBeGreaterThan(1)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Records' })).toBeNull())
    await expect(await panel()).toBeTruthy()
    await userEvent.type(field, 'i')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(field).toHaveValue(expect.stringMatching(/^Does this fit (REQ|BP|WO)-\d+ $/)))
  },
}

export const FactoryAgentOnlyCodex: Story = {
  ...page(PATH, { now, setup: () => update(s => ({ computer: { ...s.computer, agent: 'codex', agents: { ...s.computer.agents, claude: { version: null, state: 'missing' } } } })) }),
  name: 'Factory agent, only Codex on the computer',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const root = await panel()
    await expect(await root.findByText('The Factory needs Claude Code')).toBeVisible()
    await expect(root.queryByRole('combobox', { name: 'Model' })).toBeNull()
    const field = root.getByRole('textbox')
    await userEvent.type(field, 'Draft this{Enter}')
    await expect(field).toHaveValue('Draft this')
  },
}
