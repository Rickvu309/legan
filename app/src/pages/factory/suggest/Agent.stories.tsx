import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, Block, FactorySuggestion, SessionActivity, SuggestedChange } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { placesTag, readPlaces } from '../../../lib/places/places.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

const meta = {
  title: 'Pages/Factory agent',
  id: 'pages-factory-agent',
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

const caseOf = (id: string, second: number, title: string, texts: number[], proof: 'command' | 'picture' | 'person'): FactorySuggestion => {
  const { id: of, criteria } = requirement()
  const checks = texts.map(n => ({ requirement: of, criterion: criteria[n]!.id, text: criteria[n]!.text }))
  return suggestion(id, { kind: 'testCase', at: at(second), why: 'Nothing checks this yet.', record: {
    title, body: [], criteria: [], checks, proof, preconditions: 'One invoice that is due in three days.',
    steps: [{ id: 's1', action: 'Mark the invoice as paid.', expected: 'It shows as paid in the portal.' }, { id: 's2', action: 'Run the reminder job.', expected: 'No email goes out for this invoice.' }],
  } })
}
const cases = () => [caseOf('sug-case-1', 11, 'One reminder goes out three days before', [0], 'command'), caseOf('sug-case-2', 12, 'The reminder reads well on a phone', [2], 'picture'), caseOf('sug-case-3', 13, 'A paid invoice stays quiet when the job runs twice', [1, 3], 'command')]
const CASES: Setup = { path: '/blueprint/BP-1', ask: 'Suggest a test case for each acceptance criterion of this blueprint’s requirements.', activities: [...READ, step(9, 'suggest_record', 'Suggested “One reminder goes out three days before”'), ended({ body: 'I suggested three test cases for REQ-1. One of them checks two criteria together. Every criterion of REQ-1 has one.' })], suggestions: cases }

type Setup = { state?: RunState; activities?: SessionActivity[]; ask?: string; suggestions?: () => FactorySuggestion[]; run?: Partial<AgentSession['runs'][number]>; path?: string; also?: () => void; beforeEach?: () => () => void }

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

const story = (name: string, setup: Setup, play: Story['play']): Story => ({ ...page(setup.path ?? PATH, { now, setup: chat(setup), ...(setup.beforeEach && { beforeEach: setup.beforeEach }) }), name, ...(play && { play }) })

const ANSWER = 'I suggested a clearer first paragraph for this requirement, a rule for paid invoices and a criterion you can check. It doesn’t say if a client can turn reminders off. Decide that before BP-1 is approved again.'

export const Thinking: Story = story('Thinking', { state: 'running' }, async () => {
  const root = await panel()
  await expect(await root.findByRole('button', { name: 'Stop responding' })).toBeVisible()
  await expect(root.getByText('Remind clients before an invoice is due')).toBeVisible()
})

export const Reading: Story = story('Reading, each step is a quiet line that opens the record', { state: 'running', activities: [...READ, step(5, 'suggest_text', 'Writing a suggestion', 'active')] }, async () => {
  const root = await panel()
  const steps = within(await root.findByRole('list', { name: 'Steps' }))
  await expect(steps.getAllByRole('listitem')).toHaveLength(2)
  await userEvent.click(steps.getByRole('link', { name: 'Send reminders from an hourly job' }))
  await waitFor(() => expect(location.href).toContain('BP-1'))
  await expect((await panel()).getByRole('button', { name: 'Stop responding' })).toBeVisible()
})

export const Asking: Story = story('Asking, with answers to pick', { state: 'waiting_input', activities: [...READ, ended({ type: 'elicitation', body: 'Can a client turn reminders off?', choices: ['Yes, on their own page', 'No, only finance can', 'Leave it out for now'] })] }, async () => {
  const answers = within(await (await panel()).findByRole('group', { name: 'Answers' }))
  await expect(answers.getAllByRole('button').map(button => button.textContent)).toEqual(['Yes, on their own page', 'No, only finance can', 'Leave it out for now', 'You decide'])
  await expect((await panel()).getByRole('textbox')).toHaveAttribute('placeholder', 'Or type your answer')
})

export const Suggesting: Story = story('Suggestions wait above the composer', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement(), ...orders()] }, async () => {
  const waiting = await box()
  await expect(waiting.getByText('7 suggestions')).toBeVisible()
  await expect(waiting.getAllByRole('listitem')).toHaveLength(4)
  await expect(await (await panel()).findByRole('link', { name: 'Send reminders from an hourly job' })).toBeVisible()
  await expect(requirement().title).toBe('Remind clients before an invoice is due')
})

function inTheTaskApp() {
  document.head.insertAdjacentHTML('beforeend', placesTag({ factory: 'https://legan.app', task: location.origin }))
  const tag = document.head.lastElementChild!
  readPlaces()
  return () => {
    tag.remove()
    readPlaces()
  }
}

export const SuggestingInTaskApp: Story = story('In the task app, suggestions are read there and decided in the Factory', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement(), ...orders()], beforeEach: inTheTaskApp }, async () => {
  const waiting = await box()
  await expect(waiting.getByText('7 suggestions')).toBeVisible()
  await expect(waiting.getByRole('link', { name: 'Open in the Factory' })).toBeVisible()
  await expect(waiting.queryByRole('button', { name: /^(Accept|Reject)/ })).toBeNull()
})

export const SuggestingDark: Story = { ...Suggesting, play: undefined, name: 'Suggestions wait above the composer, dark', globals: { theme: 'dark' } }

const manyChanges = (): SuggestedChange[] => Array.from({ length: 128 }, (_, i) => ({ ...open, id: `chg-many-${i}`, part: 'criteria', before: null, after: { id: `crt-many-${i}`, text: `Rule ${i + 1} for a reminder.` }, follows: null }))
const LONG = 'Nhắc khách hàng ba ngày trước khi hóa đơn đến hạn, kể cả khi khách hàng có nhiều hóa đơn đến hạn trong cùng một tuần làm việc'
const crowded = () => [suggestion('sug-many', { of: requirement().id, changes: manyChanges() }), suggestion('sug-one', { of: requirement().id, at: at(10), changes: changes().slice(0, 1) }), ...orders().slice(0, 1).map(one => ({ ...one, record: { ...one.record!, title: LONG } }))]

const wordsOf = (element: Element) => {
  const range = element.ownerDocument.createRange()
  range.selectNodeContents(element)
  return range.getBoundingClientRect()
}
const nothingTouches = async (doc: Document) => {
  const head = doc.querySelector('.fac-sug-head')!
  const [fold, ...buttons] = [...head.children]
  const words = wordsOf(fold!)
  for (const button of buttons) {
    const other = button.getBoundingClientRect()
    await expect(words.right + 4 <= other.left || words.bottom <= other.top, `${fold!.textContent} keeps clear of ${button.textContent}`).toBe(true)
  }
  const rows = [...doc.querySelectorAll('.fac-sug-row')]
  await expect(rows).toHaveLength(3)
  for (const row of rows) {
    const [count, acts] = [row.querySelector('.fac-sug-count')!, row.querySelector('.fac-sug-acts')!]
    const seen = [count, acts].every(one => getComputedStyle(one).opacity !== '0')
    await expect(!seen || count.getBoundingClientRect().right + 4 <= acts.getBoundingClientRect().left, `${count.textContent} keeps clear of its marks`).toBe(true)
    await expect(row.querySelector('.fac-sug-title')!.clientWidth, 'a title keeps room').toBeGreaterThan(60)
  }
  const box = doc.querySelector('.fac-sug')!
  await expect(box.scrollWidth, 'nothing is cut').toBeLessThanOrEqual(box.clientWidth)
}

export const Crowded: Story = story('A three-digit count and a long title fit the panel', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: crowded }, async () => {
  await box()
  await nothingTouches(document)
})

export const CrowdedDark: Story = { ...Crowded, play: undefined, name: 'A three-digit count and a long title fit the panel, dark', globals: { theme: 'dark' } }

export const CrowdedAt320: Story = {
  ...inFrame('pages-factory-agent--crowded', 320, 'Suggestions at 320 px'),
  name: 'A three-digit count and a long title fit at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-agent--crowded', found => found.querySelector('.fac-sug-row'))
    await nothingTouches(doc)
  },
}

export const AcceptOne: Story = story('Accepting one record leaves the others', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement(), ...orders()] }, async () => {
  const waiting = await box()
  await userEvent.click(waiting.getByRole('button', { name: 'Accept 4 changes to Remind clients before an invoice is due' }))
  await waitFor(() => expect(requirement().title).toBe('Remind clients three days before an invoice is due'))
  await expect(requirement().criteria.at(-1)?.text).toBe('No reminder goes out for an invoice that is paid.')
  await expect(await waiting.findByText('3 suggestions')).toBeVisible()
  await waitFor(() => expect(screen.getByText('4 changes accepted')).toBeVisible())
  await userEvent.click(within(document.querySelector<HTMLElement>('.toasts')!).getByRole('button', { name: 'Undo' }))
  await waitFor(async () => expect((await box()).getByText('7 suggestions')).toBeVisible())
  await expect(requirement().title).toBe('Remind clients before an invoice is due')
})

export const RejectAll: Story = story('Reject all says what it covers and changes nothing', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement(), ...orders()] }, async () => {
  const before = JSON.stringify([getState().requirements, getState().workOrders])
  await userEvent.click((await box()).getByRole('button', { name: 'Reject all 7 suggestions in this chat' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Suggestions in this chat' })).toBeNull())
  await expect(JSON.stringify([getState().requirements, getState().workOrders])).toBe(before)
})

export const Stale: Story = story('An edit made since is never overwritten', {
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

export const NewRecord: Story = story('A new work order can be read before it is created', { activities: [...WORKED, ended({ body: 'I cut the blueprint into three work orders.' })], suggestions: orders }, async () => {
  const waiting = await box()
  await userEvent.click(waiting.getByRole('button', { name: 'Send one reminder for each invoice New work order' }))
  const dialog = within(await screen.findByRole('dialog', { name: /New work order/ }))
  await waitFor(() => expect(dialog.getByText('Pick the invoices that are due in three days')).toBeVisible())
  const count = getState().workOrders!.length
  await userEvent.click(dialog.getByRole('button', { name: 'Create work order' }))
  await waitFor(() => expect(getState().workOrders).toHaveLength(count + 1))
})

export const TestCases: Story = story('A suggested test case says what it checks, how it is proved and each step', CASES, async () => {
  const waiting = await box()
  await expect(waiting.getByText('3 suggestions')).toBeVisible()
  await userEvent.click(waiting.getByRole('button', { name: 'A paid invoice stays quiet when the job runs twice New test case' }))
  const dialog = within(await screen.findByRole('dialog', { name: /New test case/ }))
  for (const at of [1, 3]) await waitFor(() => expect(dialog.getByText(requirement().criteria[at]!.text)).toBeVisible())
  await waitFor(() => expect(dialog.getByText('A command')).toBeVisible())
  await waitFor(() => expect(dialog.getByText('No email goes out for this invoice.')).toBeVisible())
  const left = (text: string) => Math.round(dialog.getByText(text).getBoundingClientRect().left)
  await waitFor(() => expect(left('Run the reminder job.')).toBe(left('What to do')))
  await expect(left('No email goes out for this invoice.')).toBe(left('What should happen'))
  await expect(dialog.getByRole('button', { name: 'Create test case' })).toBeEnabled()
})

export const KnewATestCase: Story = story('A suggested work order names the test cases its agent had read', { activities: [...READ, ended({ body: 'I suggested one work order for BP-1.' })], suggestions: () => orders().slice(0, 1).map(one => ({ ...one, tests: { cases: ['tcs-2'], how: 'read' } })) }, async () => {
  const waiting = await box()
  await userEvent.click(await waiting.findByRole('button', { name: /^Pick the invoices that are due in three days/ }))
  const dialog = within(await screen.findByRole('dialog', { name: /New work order/ }))
  await waitFor(() => expect(dialog.getByText('Written by an agent that had read TC-2')).toBeVisible())
  const placed = (text: string) => dialog.getByText(text).getBoundingClientRect()
  await waitFor(() => expect(placed('Add the query and its test. Send nothing yet.').top - placed('Written by an agent that had read TC-2').bottom).toBeLessThanOrEqual(20))
  await expect(dialog.getByRole('button', { name: 'Create work order' })).toBeEnabled()
})

const tabTo = async (name: RegExp, toast = '') => {
  for (let left = 150; left; left--) {
    await userEvent.tab()
    const now = document.activeElement
    if (now && (!toast || now.closest('.toast')?.textContent?.includes(toast)) && name.test(now.getAttribute('aria-label') ?? now.textContent ?? '')) return now
  }
  throw new Error(`Tab never reached ${name}`)
}

export const TestCasesByKeyboard: Story = story('Test cases are accepted, rejected and brought back by keyboard', CASES, async () => {
  const waiting = await box()
  const count = getState().testCases!.length
  waiting.getByRole('button', { name: /^One reminder goes out/ }).focus()
  await tabTo(/^Accept new test case One reminder/)
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(getState().testCases).toHaveLength(count + 1))
  await expect(getState().testCases!.at(-1)).toMatchObject({ requirement: requirement().id, criterion: requirement().criteria[0]!.id, proof: 'command' })
  await waitFor(() => expect(document.activeElement).toHaveAccessibleName(/^The reminder reads well/))
  await tabTo(/^Reject new test case The reminder reads well/)
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(document.activeElement).toHaveAccessibleName(/^A paid invoice stays quiet/))
  await expect(waiting.getByText('1 suggestion')).toBeVisible()
  await expect(getState().testCases).toHaveLength(count + 1)
  await tabTo(/^Undo$/, '1 test case created')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(getState().testCases).toHaveLength(count))
  await expect(waiting.getByText('2 suggestions')).toBeVisible()
})

export const OutdatedTestCase: Story = story('A test case for a criterion that changed since can only be rejected', {
  ...CASES, also: () => patch('requirements', requirement().id, { criteria: requirement().criteria.map((one, i) => i === 3 ? { ...one, text: 'The job never sends twice in one week.' } : one) }),
}, async () => {
  const waiting = await box()
  await expect(waiting.getByText('Outdated')).toBeVisible()
  await expect(waiting.queryByRole('button', { name: /^Accept new test case A paid invoice/ })).toBeNull()
  await userEvent.click(waiting.getByRole('button', { name: /^A paid invoice stays quiet/ }))
  const dialog = within(await screen.findByRole('dialog', { name: /New test case/ }))
  await waitFor(() => expect(dialog.getByText('A criterion of REQ-1 changed after this test case was written. Ask Legan to write it again.')).toBeVisible())
  await expect(dialog.queryByRole('button', { name: 'Create test case' })).toBeNull()
  await userEvent.click(dialog.getByRole('button', { name: 'Reject' }))
  await expect(await waiting.findByText('2 suggestions')).toBeVisible()
})

const LONG_BODY: Block[] = [
  { id: 'where', type: 'h', level: 2, text: 'Where it goes' },
  ...Array.from({ length: 10 }, (_, i) => para(`where-${i}`, `Step ${i + 1} reads the open invoices in src/reminders/job.ts, leaves out the ones that are paid, and writes one line for each client who still has to pay.`)),
  { id: 'how', type: 'h', level: 2, text: 'How it is checked' },
  ...Array.from({ length: 6 }, (_, i) => para(`how-${i}`, `Check ${i + 1} runs the job twice on the same day and finds one reminder for each invoice.`)),
]
const CRITERIA = Array.from({ length: 6 }, (_, i) => ({ id: `crt-long-${i}`, text: `Rule ${i + 1}: an invoice that is due in three days gets one reminder, also when the job runs again.` }))
const HEADS = { blueprint: ['Files it names', 'Answers'], requirement: ['Acceptance criteria'], workOrder: ['Acceptance criteria', 'Out of scope', 'Cut from'] }
const longRecord = (kind: FactorySuggestion['kind'], more: Partial<NonNullable<FactorySuggestion['record']>>) => (): FactorySuggestion[] => [suggestion('sug-long', {
  kind, record: { title: 'Send the reminders', body: LONG_BODY, criteria: [], outOfScope: '', blockedBy: [], ...more },
  ...(kind === 'blueprint' && { read: { repository: 'github.com/kestrel/portal', commit: '4f2c9a1'.padEnd(40, '0'), files: [{ path: 'src/reminders/job.ts', mark: 'there' }] } }),
})]

const readsInOrder = async (doc: Document, heads: string[]) => {
  const body = await waitFor(() => {
    const found = doc.querySelector<HTMLElement>('.fac-sug-new')
    if (!found?.textContent.includes('Check 6 runs the job twice')) throw new Error('The new record is not open yet.')
    return found
  })
  const parts = [...body.children]
  await expect([...body.querySelectorAll(':scope > section > h3')].map(head => head.textContent)).toEqual(heads)
  for (const [i, part] of parts.slice(1).entries()) {
    await expect(wordsOf(parts[i]!).bottom, `“${part.textContent.slice(0, 20)}” starts below what comes before it`).toBeLessThanOrEqual(part.getBoundingClientRect().top)
  }
  await expect(body.scrollHeight, 'the text is longer than the dialog').toBeGreaterThan(body.clientHeight)
  await expect(body.scrollWidth, 'nothing is cut').toBeLessThanOrEqual(body.clientWidth)
  body.scrollTop = body.scrollHeight
  await expect(wordsOf(parts.at(-1)!).bottom, 'the end can be read').toBeLessThanOrEqual(body.getBoundingClientRect().bottom)
}

const longStory = (name: string, kind: FactorySuggestion['kind'], more: Partial<NonNullable<FactorySuggestion['record']>>, heads: string[]): Story =>
  story(name, { activities: [...WORKED, ended({ body: 'I suggested a new record.' })], suggestions: longRecord(kind, more) }, async () => {
    await userEvent.click((await box()).getByRole('button', { name: /^Send the reminders New/ }))
    await screen.findByRole('dialog', { name: /: Send the reminders$/ })
    await readsInOrder(document, heads)
  })

export const LongBlueprint: Story = longStory('A new blueprint longer than the dialog scrolls, and no part covers another', 'blueprint', { requirements: ['rqm-1'] }, HEADS.blueprint)
export const LongRequirement: Story = longStory('A new requirement longer than the dialog scrolls, and no part covers another', 'requirement', { criteria: CRITERIA }, HEADS.requirement)
export const LongWorkOrder: Story = longStory('A new work order longer than the dialog scrolls, and no part covers another', 'workOrder', { criteria: CRITERIA, outOfScope: 'The email template.', blueprint: 'bpr-1' }, HEADS.workOrder)

const longAt390 = (id: string, title: string, heads: string[]): Story => ({
  ...inFrame(id, 390, `${title} at 390 px`),
  name: `${title} longer than the dialog scrolls at 390 px`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => found.querySelector('.fac-sug-new'))
    await readsInOrder(doc, heads)
  },
})
export const LongBlueprintAt390: Story = longAt390('pages-factory-agent--long-blueprint', 'A new blueprint', HEADS.blueprint)
export const LongRequirementAt390: Story = longAt390('pages-factory-agent--long-requirement', 'A new requirement', HEADS.requirement)
export const LongWorkOrderAt390: Story = longAt390('pages-factory-agent--long-work-order', 'A new work order', HEADS.workOrder)

export const ChangedWhileReading: Story = story('A new record that changed while you read it is not created', { activities: [...WORKED, ended({ body: 'I cut the blueprint into three work orders.' })], suggestions: orders }, async () => {
  const waiting = await box()
  const count = getState().workOrders!.length
  const read = async (title: string) => {
    await userEvent.click(waiting.getByRole('button', { name: new RegExp(`^${title}`) }))
    return within(await screen.findByRole('dialog', { name: /New work order/ }))
  }
  const first = await read('Send one reminder for each invoice')
  const { record } = getState().factorySuggestions!.find(one => one.id === 'sug-order-1')!
  patch('factorySuggestions', 'sug-order-1', { record: { ...record!, title: 'Send two reminders' } })
  await userEvent.click(first.getByRole('button', { name: 'Create work order' }))
  await expect(await waiting.findByText('This changed while you read it: “Send two reminders”. Open it again, then decide.')).toBeVisible()
  await expect(getState().workOrders).toHaveLength(count)
  const again = await read('Send two reminders')
  await userEvent.click(again.getByRole('button', { name: 'Create work order' }))
  await waitFor(() => expect(getState().workOrders).toHaveLength(count + 1))
})

export const Nothing: Story = story('Nothing to suggest', { activities: [...READ, ended({ body: 'REQ-1 already says who it is for, what should happen and how to check it. I have nothing to change.' })] }, async () => {
  const root = await panel()
  await expect(await root.findByText(/I have nothing to change/)).toBeVisible()
  await expect(root.queryByRole('region', { name: 'Suggestions in this chat' })).toBeNull()
})

export const SameTitle: Story = story('Two records with one title are told apart', { activities: [...READ, ended({ body: 'REQ-1 repeats REQ-2.' })], also: () => patch('requirements', getState().requirements!.find(r => r.key === 'REQ-2')!.id, { title: requirement().title }) }, async () => {
  const root = await panel()
  await expect(await root.findByRole('link', { name: 'REQ-1 Remind clients before an invoice is due' })).toBeVisible()
  await expect(root.getByRole('link', { name: 'REQ-2 Remind clients before an invoice is due' })).toBeVisible()
})

export const Stopped: Story = story('Stopped, keeps what it suggested', { state: 'stopped', activities: [...WORKED, ended({ signal: 'stop', body: 'Stopped before finishing.' })], suggestions: () => [toRequirement()] }, async () => {
  await expect(await (await panel()).findByRole('button', { name: 'Continue' })).toBeVisible()
  await expect((await box()).getByText('4 suggestions')).toBeVisible()
})

export const Failed: Story = story('Failed', { state: 'failed', activities: [...READ, ended({ type: 'error', body: 'Claude Code is signed out on this computer. Sign in to it there, then try again.' })], run: { error: 'Claude Code is signed out on this computer.' } }, async () => {
  await expect(await (await panel()).findByRole('button', { name: 'Try again' })).toBeVisible()
})

const NOT_SAVED = 'A suggestion wasn’t saved.'
const unsaved = (name: string, steps: SessionActivity[], line = NOT_SAVED, more: Partial<Setup> = {}): Story => story(name, { activities: [...READ, ...steps, ended({ body: ANSWER })], ...more }, async () => {
  const root = await panel()
  const fold = await root.findByRole('button', { name: /^Worked for/ })
  const told = root.getByRole('button', { name: line })
  await expect(told).toBeVisible()
  await expect(told).toHaveAttribute('aria-expanded', 'false')
  fold.focus()
  await userEvent.tab()
  await expect(told).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  await waitFor(() => expect(root.getByRole('list', { name: 'Steps' })).toBeVisible())
  await userEvent.keyboard('{Enter}')
  await expect(fold).toHaveAttribute('aria-expanded', 'false')
  await expect(told).toHaveFocus()
})
const failedText = (n: number) => step(n, 'suggest_text', 'Writing a suggestion', 'failed')

export const Unsaved: Story = unsaved('A suggestion that wasn’t saved is told outside the closed part', [failedText(9)])

export const UnsavedNamed: Story = unsaved('A different suggestion was saved', [
  step(9, 'suggest_record', 'Suggested “Quiet hours”', 'failed'),
  step(12, 'suggest_record', 'Suggested “Reminder times”'),
], 'The suggestion “Quiet hours” wasn’t saved.')

export const UnsavedChanges: Story = unsaved('Changes to one record weren’t saved', [
  step(9, 'suggest_text', 'Suggested changes to REQ-1', 'failed'),
], 'The suggested changes to REQ-1 weren’t saved.')

export const UnsavedThenSaved: Story = story('A suggestion that was saved on the second try shows nothing extra', { activities: [...READ, failedText(9), step(12, 'suggest_text', 'Suggested changes to REQ-1'), ended({ body: ANSWER })], suggestions: () => [toRequirement()] }, async () => {
  const root = await panel()
  await expect(await root.findByRole('button', { name: /^Worked for/ })).toBeVisible()
  await expect(root.queryByRole('button', { name: /suggestion wasn’t saved/ })).toBeNull()
})

export const UnsavedTwiceThenSaved: Story = unsaved('A suggestion failed twice and one was saved', [failedText(9), failedText(12), step(15, 'suggest_text', 'Suggested changes to REQ-1')], NOT_SAVED, { suggestions: () => [toRequirement()] })

export const UnsavedTwo: Story = unsaved('Two suggestions that weren’t saved are one line', [failedText(9), step(12, 'suggest_record', 'Writing a suggestion', 'failed')], 'At least one suggestion wasn’t saved.')

export const UnsavedTwoNamed: Story = unsaved('Two different suggestions weren’t saved', [
  step(9, 'suggest_text', 'Suggested changes to REQ-1', 'failed'),
  step(12, 'suggest_record', 'Suggested “Quiet hours”', 'failed'),
], '2 suggestions weren’t saved.')

const longSuggestion = 'Reminder'.repeat(7)
export const UnsavedLong: Story = unsaved('A long suggestion name wraps', [
  step(9, 'suggest_record', `Suggested “${longSuggestion}”`, 'failed'),
], `The suggestion “${longSuggestion}” wasn’t saved.`)

export const UnsavedAt320: Story = {
  ...inFrame('pages-factory-agent--unsaved-long', 320, 'A suggestion that wasn’t saved at 320 px'),
  name: 'A suggestion that wasn’t saved at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-agent--unsaved-long', found => found.querySelector('.as-fold-note'))
    const line = doc.querySelector('.as-fold-note')!
    await expect(line).toHaveTextContent(`The suggestion “${longSuggestion}” wasn’t saved.`)
    const [box, words] = [line.getBoundingClientRect(), wordsOf(line.querySelector('span')!)]
    await expect(words.left).toBeGreaterThanOrEqual(box.left)
    await expect(words.right).toBeLessThanOrEqual(box.right)
    await expect(box.right).toBeLessThanOrEqual(doc.documentElement.clientWidth)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

const queued = (queuedCause: string, queuedReason: string): Setup => ({ state: 'queued', also: () => update({ agentRuns: [{ id: RUN, session: SESSION, state: 'queued', agent: 'claude', queuedCause, queuedReason } as unknown as NonNullable<ReturnType<typeof getState>['agentRuns']>[number]] }) })

export const Offline: Story = story('Its computer is offline', queued('all_offline', 'None of your computers is online. Wake one up. If one is on already, start Legan again there, and the work begins.'), async () => {
  await expect(await (await panel()).findByText('Waiting for a computer to come online')).toBeVisible()
})

export const NoComputer: Story = story('No computer connected', queued('no_computer', 'No computer is connected yet. Connect one in Settings, Computers, and the work begins.'), async () => {
  await expect(await (await panel()).findByRole('button', { name: 'Connect a computer' })).toBeVisible()
})

export const LongText: Story = story('Long Vietnamese names', {
  activities: [...WORKED, ended({ body: 'REQ-1 và BP-1 đã rõ. Tôi đề xuất bốn thay đổi.' })], suggestions: () => [toRequirement(), ...orders().map(item => ({ ...item, record: { ...item.record!, title: LONG } }))], also: () => patch('requirements', requirement().id, { title: LONG }),
}, async () => {
  const root = await screen.findByRole('complementary', { name: 'Agent' })
  await within(root).findByRole('region', { name: 'Suggestions in this chat' })
  await expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
})

export const Starts: Story = {
  ...page('/blueprint/BP-1', { now }),
  name: 'Starting points fit the open page',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const root = await panel()
    await waitFor(() => expect(root.getByRole('button', { name: 'Check it against its requirements' })).toBeVisible())
    await userEvent.click(root.getByRole('button', { name: 'Cut it into work orders' }))
    await expect(root.getByRole('textbox')).toHaveValue('Cut this blueprint into work orders.')
    navigate(PATH)
    await expect(await (await panel()).findByRole('button', { name: 'Suggest a blueprint for it' })).toBeVisible()
  },
}

export const Mention: Story = {
  ...page(PATH, { now }),
  name: '@ finds records of this project',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const field = await (await panel()).findByRole<HTMLTextAreaElement>('textbox')
    await userEvent.type(field, 'Does this fit @rem')
    const list = within(await screen.findByRole('listbox', { name: 'Records' }))
    await expect(list.getAllByRole('option').length).toBeGreaterThan(1)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Records' })).toBeNull())
    await panel()
    await userEvent.type(field, 'i')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(field.value).toMatch(/^Does this fit (REQ|BP|WO)-\d+ $/))
  },
}

export const OnlyCodex: Story = {
  ...page(PATH, { now, setup: () => update(s => ({ computer: { ...s.computer, agent: 'codex', agents: { ...s.computer.agents, claude: { version: null, state: 'missing' } } } })) }),
  name: 'Only Codex on the computer',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const root = await panel()
    await waitFor(() => expect(root.getByText('The Factory needs Claude Code')).toBeVisible())
    await expect(root.queryByRole('combobox', { name: 'Model' })).toBeNull()
    const field = root.getByRole('textbox')
    await userEvent.type(field, 'Draft this{Enter}')
    await expect(field).toHaveValue('Draft this')
  },
}

export const AcceptAll: Story = story('Accept all says what it changed and what it created', { activities: [...WORKED, ended({ body: ANSWER })], suggestions: () => [toRequirement(), ...orders()] }, async () => {
  await userEvent.click((await box()).getByRole('button', { name: 'Accept all 7 suggestions in this chat' }))
  await waitFor(() => expect(screen.getByText('4 changes accepted, 3 work orders created')).toBeVisible())
})

export const EndInView: Story = story('The end of a long answer stays in view above the suggestions', { activities: [...WORKED, ended({ body: Array.from({ length: 14 }, (_, i) => `${i + 1}. ${ANSWER}`).join('\n\n') })], suggestions: () => [toRequirement(), ...orders()] }, async () => {
  await box()
  const body = (await screen.findByRole('complementary', { name: 'Agent' })).querySelector('.ap-body')!
  await waitFor(() => expect(body.scrollHeight - body.scrollTop - body.clientHeight).toBeLessThanOrEqual(4))
  await expect(body.scrollTop).toBeGreaterThan(0)
})

export const EditedBlueprint: Story = {
  ...page('/blueprint/BP-1', { now, setup: () => { patch('blueprints', getState().blueprints!.find(b => b.key === 'BP-1')!.id, { title: 'Edited since it was approved' }) } }),
  name: 'A blueprint edited since its approval can’t be cut into work orders',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const root = await panel()
    await waitFor(() => expect(root.getByRole('button', { name: 'Check it against its requirements' })).toBeVisible())
    await expect(root.queryByRole('button', { name: 'Cut it into work orders' })).toBeNull()
  },
}
