import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Block, LineReason, WorkHold, WorkOrder, WorkOrdersView, WorkOrderStage } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { factoryApi, standIn } from '../api.ts'
import { answersAtOnce, slowAnswers } from '../attempts/samples.ts'
import { DEMO_TARGET, fleet } from '../kit/fleet.ts'
import { editRecord, recordSaved } from '../kit/useEdits.ts'
import { addOrder, startOver } from '../work-orders/samples.ts'
import { DEFAULT_VIEW } from '../work-orders/view.ts'

const meta = { title: 'Pages/Factory build several', id: 'pages-factory-press', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Made = [stage: WorkOrderStage, extra?: Partial<WorkOrder>]

const LIST = '/factory/invoices/work-orders'
const TITLES = ['Export invoices as CSV', 'Show the total of each client', 'Mark a paid invoice', 'Send a copy to finance', 'Search invoices by number', 'Print an invoice', 'Sort by due date', 'Show late invoices first']
const LONG = 'Kiểm thử việc xuất hóa đơn cùng nhân viên kế toán và mười hai khách hàng đầu tiên trước khi mở cho tất cả mọi người'
const naming = (text: string): Block[] => [{ id: 'b1', type: 'p', text }]

const fill = (made: Made[], view: Partial<WorkOrdersView> = {}) => () => {
  startOver()
  made.forEach(([stage, extra], i) => addOrder(stage, { target: stage === 'ready' ? DEMO_TARGET : null, title: TITLES[i] ?? `Invoice step ${i + 1}`, ...extra }))
  update({ factoryViews: { workOrders: { invoices: { now: { ...DEFAULT_VIEW, ...view } } } } })
}
const list = (made: Made[], view?: Partial<WorkOrdersView>) => page(LIST, { setup: fill(made, view) })

const waiting = (why: LineReason): Partial<WorkOrder> => ({ line: { press: 'prs-1', at: '2027-01-13T02:00:00.000Z', why } })
const orderOf = (key: string) => getState().workOrders!.find(one => one.key === key)!
const bar = async () => within(await screen.findByRole('toolbar', { name: 'Bulk actions' }))

async function selectAll(canvasElement: HTMLElement) {
  await userEvent.click(await within(canvasElement).findByRole('checkbox', { name: 'Select all' }))
  return bar()
}

const openBuild = (label: string, title: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  await userEvent.click((await selectAll(canvasElement)).getByRole('button', { name: label }))
  await waitFor(() => expect(screen.getByRole('dialog', { name: title })).toBeVisible())
}

const dark = (story: Story, name: string): Story => ({ ...story, name, globals: { theme: 'dark' } })

const READY: Made[] = [['ready'], ['ready'], ['ready']]
const SOME: Made[] = [['ready'], ['ready'], ['ready', { blockedBy: ['wor-1'] }], ['draft'], ['delivered']]

export const BarAll: Story = {
  ...list(READY),
  name: 'Bar, all can start',
  play: async ({ canvasElement }) => {
    const actions = await selectAll(canvasElement)
    await waitFor(() => expect(actions.getByRole('button', { name: 'Build' })).toBeVisible())
  },
}
export const BarAllDark = dark(BarAll, 'Bar, all can start, dark')

export const BarSome: Story = {
  ...list(SOME),
  name: 'Bar, some can start',
  play: async ({ canvasElement }) => {
    const actions = await selectAll(canvasElement)
    await waitFor(() => expect(actions.getByRole('button', { name: 'Build 3 of 5' })).toBeVisible())
  },
}
export const BarSomeDark = dark(BarSome, 'Bar, some can start, dark')

export const None: Story = {
  ...list([['draft'], ['delivered']]),
  name: 'None can start, and the dialog says why',
  play: async context => {
    await openBuild('Build 0 of 2', 'None of these can start')(context)
    await expect(screen.getByText('WO-1 isn’t marked ready.')).toBeVisible()
    await expect(screen.getByText('WO-2 is already delivered.')).toBeVisible()
  },
}
export const NoneDark = dark(None, 'None can start, dark')

export const UnknownStage: Story = {
  ...list([['draft'], ['newer_stage' as never]]),
  name: 'A work order in a stage this page doesn’t know asks for a new page',
  play: async context => {
    await openBuild('Build 0 of 2', 'None of these can start')(context)
    await waitFor(() => expect(screen.getByText('WO-2 is in a stage this page doesn’t know. Reload the page.')).toBeVisible())
  },
}

export const NoHint: Story = {
  ...list(READY),
  name: 'The press starts three',
  play: async context => {
    await openBuild('Build', 'Build 3 work orders')(context)
    const dialog = within(screen.getByRole('dialog'))
    await expect(dialog.queryByText(/may conflict/)).toBeNull()
    const build = dialog.getByRole('button', { name: 'Build 3' })
    await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(build)
    await waitFor(() => expect(screen.getByText('3 builds started')).toBeVisible())
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull())
    await expect(getState().workOrders!.every(one => one.attempts === 1)).toBe(true)
  },
}

let presses = 0
const countPresses = () => {
  const all = factoryApi()
  const before = all.press
  presses = 0
  all.press = async input => {
    presses++
    return before(input)
  }
  return () => {
    all.press = before
    answersAtOnce()
  }
}
const checked = page(LIST, {
  setup: () => {
    fill(READY)()
    const { computers, accounts } = fleet()
    update({ computers: [...computers], agentAccounts: [...accounts] })
  },
  beforeEach: countPresses,
})
const slowSave = () => {
  const counted = countPresses()
  return () => {
    counted()
    standIn.waitMs = 0
  }
}
const later = () => new Promise(resolve => setTimeout(resolve, 300))

async function pressWhileChecking(context: { canvasElement: HTMLElement }, status: 'online' | 'offline' = 'online') {
  await openBuild('Build', 'Build 3 work orders')(context)
  const build = screen.getByRole('button', { name: 'Build 3' })
  await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
  await later()
  const arrive = slowAnswers()
  update(s => ({ computers: s.computers!.map(one => ({ ...one, status, lastSeenAt: '2027-01-13T02:00:00.000Z' })) }))
  await later()
  await userEvent.dblClick(build)
  await waitFor(() => expect(build, 'the press is waiting').toHaveAttribute('aria-busy', 'true'))
  await expect(presses).toBe(0)
  return arrive
}
const attemptsOf = () => getState().workOrders!.map(one => one.attempts)

export const PressHeld: Story = {
  ...checked,
  name: 'A press while Legan checks the computers waits',
  play: async context => { await pressWhileChecking(context) },
}
export const PressHeldDark = dark(PressHeld, 'A press while Legan checks the computers waits, dark')

export const PressHeldThenStarts: Story = {
  ...checked,
  name: 'A press that waited starts each build once',
  play: async context => {
    const arrive = await pressWhileChecking(context)
    arrive()
    await waitFor(() => expect(screen.getByText('3 builds started')).toBeVisible())
    await later()
    await expect(presses).toBe(1)
    await expect(attemptsOf()).toEqual([1, 1, 1])
  },
}

export const PressHeldThenBlocked: Story = {
  ...checked,
  name: 'A press that waited says why nothing starts',
  play: async context => {
    const arrive = await pressWhileChecking(context, 'offline')
    arrive()
    const dialog = within(screen.getByRole('dialog', { name: 'Build 3 work orders' }))
    await waitFor(() => expect(dialog.getByText(/has been offline since/, { selector: '.ft-why-says *' })).toBeVisible())
    await later()
    await expect(dialog.getByRole('button', { name: 'Build 3' })).toHaveAttribute('aria-disabled', 'true')
    await expect(presses).toBe(0)
    await expect(attemptsOf()).toEqual([0, 0, 0])
  },
}

export const PressHeldThenClosed: Story = {
  ...checked,
  name: 'Closing the dialog drops a press that waits',
  play: async context => {
    const arrive = await pressWhileChecking(context)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByText('The page changed, so nothing was built.')).toBeVisible())
    arrive()
    await later()
    await expect(presses).toBe(0)
    await expect(attemptsOf()).toEqual([0, 0, 0])
  },
}

const withKey = () => {
  fill(READY)()
  const { computers, accounts } = fleet()
  update({ computers: [...computers], agentAccounts: accounts.map(one => one.id === DEMO_TARGET.account ? { ...one, method: 'api_key', plan: null, label: 'API key' } : one) })
}

export const AccountCosts: Story = {
  ...page(LIST, { setup: withKey }),
  name: 'Build several with an account that costs money: the dialog names it and says so',
  play: async context => {
    await openBuild('Build', 'Build 3 work orders')(context)
    await waitFor(() => expect(within(screen.getByRole('dialog', { name: 'Build 3 work orders' })).getByText('Claude Code, API key costs money for each use.')).toBeVisible())
  },
}

export const Hint: Story = {
  ...list([['ready', { body: naming('Change src/export.ts.') }], ['ready', { body: naming('Add a column in src/export.ts.') }], ['ready']]),
  name: 'Two name the same file',
  play: async context => {
    await openBuild('Build', 'Build 3 work orders')(context)
    await expect(screen.getByText('WO-1 and WO-2 both name src/export.ts. Their pull requests may conflict.')).toBeVisible()
  },
}
export const HintDark = dark(Hint, 'Two name the same file, dark')

export const Mixed: Story = {
  ...list([['ready', { target: { ...DEMO_TARGET, account: 'this-codex' } }], ['ready', { target: DEMO_TARGET }], ['ready', { blockedBy: ['wor-1'] }], ['draft'], ['delivered']]),
  name: 'Some start, one waits, two can’t, and one had another choice',
  play: async context => {
    await openBuild('Build 3 of 5', 'Build 3 of 5 work orders')(context)
    const dialog = within(screen.getByRole('dialog'))
    await waitFor(() => expect(dialog.getByText('2 start now. 1 waits in line and starts without another press.')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('WO-3: Waiting for WO-1 to be merged.')).toBeVisible())
    await expect(dialog.queryByText(/had another choice/)).toBeNull()
    await userEvent.click(dialog.getByRole('button', { name: 'Account: Choose account' }))
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Account' })).getByText(/^Claude Code/))
    await waitFor(() => expect(dialog.getByText('1 of these had another choice. This build uses the one above.')).toBeVisible())
    const build = dialog.getByRole('button', { name: 'Build 3' })
    await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
  },
}
export const MixedDark = dark(Mixed, 'Some start, one waits, two can’t, dark')

export const WaitingKeepsChoice: Story = {
  ...list([['ready'], ['ready', { target: null, blockedBy: ['wor-1'] }]]),
  name: 'After the press the row says why it waits, and keeps the choice',
  play: async context => {
    await openBuild('Build', 'Build 2 work orders')(context)
    const build = screen.getByRole('button', { name: 'Build 2' })
    await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(build)
    await waitFor(() => expect(screen.getByText('1 started, 1 in line')).toBeVisible())
    await expect(await within(context.canvasElement).findByText('Waiting for WO-1 to be merged', { selector: '.ot-why > span' })).toBeVisible()
    await waitFor(() => expect(orderOf('WO-2').target).toMatchObject({ machine: 'this' }))
  },
}

export const StartedKeepsChoice: Story = {
  ...list([['ready'], ['ready', { blockedBy: ['wor-1'] }], ['ready', { target: null }]]),
  name: 'An account chosen in the dialog is kept in each work order that it builds, also when the build starts at once',
  play: async context => {
    await openBuild('Build', 'Build 3 work orders')(context)
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.click(dialog.getByRole('button', { name: /^Account/ }))
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Account' })).getByText(/^Codex/))
    const build = dialog.getByRole('button', { name: 'Build 3' })
    await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(build)
    await waitFor(() => expect(screen.getByText('2 started, 1 in line')).toBeVisible())
    await waitFor(() => expect(['WO-1', 'WO-2', 'WO-3'].map(key => orderOf(key).target?.account)).toEqual(['this-codex', 'this-codex', 'this-codex']))
  },
}

export const StartedWithoutChoice: Story = {
  ...list([['ready'], ['ready', { target: null }]]),
  name: 'A build that starts with the account the dialog fills in changes no work order',
  play: async context => {
    await openBuild('Build', 'Build 2 work orders')(context)
    const build = screen.getByRole('button', { name: 'Build 2' })
    await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(build)
    await waitFor(() => expect(screen.getByText('2 builds started')).toBeVisible())
    await Promise.all(['WO-1', 'WO-2'].map(key => recordSaved('workOrders', orderOf(key).id)))
    await expect([orderOf('WO-1').target, orderOf('WO-2').target]).toEqual([DEMO_TARGET, null])
  },
}

export const ByKeyboard: Story = {
  ...list(READY),
  name: 'B opens Build while rows are selected, and not while typing',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('checkbox', { name: 'Select all' })
    await userEvent.keyboard('b')
    await expect(screen.queryByRole('dialog')).toBeNull()
    await selectAll(canvasElement)
    await userEvent.click(c.getByRole('searchbox', { name: 'Search work orders' }))
    await userEvent.keyboard('b')
    await expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.clear(c.getByRole('searchbox', { name: 'Search work orders' }))
    c.getByRole('searchbox', { name: 'Search work orders' }).blur()
    await bar()
    await userEvent.keyboard('b')
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Build 3 work orders' })).toBeVisible())
  },
}

const FIFTY: Made[] = Array.from({ length: 50 }, (_, i) => ['ready', { title: `${LONG} ${i + 1}`, body: naming(`Change src/${'very-long-folder-name/'.repeat(4)}export-${i % 6}.ts.`), ...(i > 40 && { blockedBy: ['wor-1'] }) }])

export const Fifty: Story = { ...list(FIFTY), name: '50 with long names', play: openBuild('Build', 'Build 50 work orders') }
export const FiftyDark = dark(Fifty, '50 with long names, dark')

const REASONS: Made[] = [
  ['ready', { blockedBy: ['wor-6'], ...waiting({ kind: 'merge', orders: ['wor-6'] }) }],
  ['ready', { title: LONG, blockedBy: ['wor-7'], ...waiting({ kind: 'not_merged', order: 'wor-7' }) }],
  ['ready', waiting({ kind: 'reviews', count: 3 })],
  ['ready', waiting({ kind: 'reviews', count: 0 })],
  ['ready', waiting({ kind: 'refused', reason: 'machine_offline', text: 'Studio Mac is offline. Turn it on, or choose another computer.' })],
  ['running'],
  ['closed'],
  ['queued'],
]
const queue = () => {
  const [, , , , , , , last] = getState().workOrders!
  const attempt = getState().workAttempts!.find(one => one.id === last!.latestAttempt)!
  update(s => ({ agentRuns: [...(s.agentRuns ?? []).filter(one => one.id !== attempt.run), { ...s.agentRuns![0]!, id: attempt.run, state: 'queued', queuedReason: 'Studio Mac is busy with another build.' }] }))
}
const reasons = (view?: Partial<WorkOrdersView>) => page(LIST, { setup: () => { fill(REASONS, view)(); queue() } })

const reasonsFit = (doc: Document, count: number) => waitFor(() => {
  const reasons = [...doc.querySelectorAll<HTMLElement>('.ot-why-under')]
  expect(reasons).toHaveLength(count)
  for (const reason of reasons) for (const [box, line] of [[reason, 0], [reason.closest<HTMLElement>('.rt-first')!, 1], [reason.closest<HTMLElement>('.rt-row')!, 1]] as const) {
    expect(box.scrollHeight, reason.textContent).toBeLessThanOrEqual(box.clientHeight + line)
    expect(reason.getBoundingClientRect().bottom, reason.textContent).toBeLessThanOrEqual(box.getBoundingClientRect().bottom)
  }
  const rows = [...doc.querySelectorAll('.rt-row')].map(one => one.getBoundingClientRect())
  for (const [i, row] of rows.entries()) if (i) expect(row.top).toBeGreaterThanOrEqual(rows[i - 1]!.bottom - 1)
})

export const Reasons: Story = {
  ...reasons(),
  name: 'Each reason on its row',
  play: async ({ canvasElement }) => {
    for (const words of ['Waiting for WO-6 to be merged', 'The pull request of WO-7 was closed without a merge', '3 results wait for your review', 'Starts when a build of this project is reviewed', 'Studio Mac is offline. Turn it on, or choose another computer.', 'Studio Mac is busy with another build.'])
      await waitFor(() => expect(within(canvasElement).getByText(words, { selector: canvasElement.querySelector('.rtable.narrow') ? '.ot-why-under' : '.ot-why > span' })).toBeVisible())
  },
}
export const ReasonsDark = dark(Reasons, 'Each reason on its row, dark')
const HOLDS: [waits: WorkHold['waits'], known: boolean][] = [['reset', true], ['trial', false], ['go_on', false], ['go_on', true]]
const untilReset = (time: string): string => `The account’s limit resets tomorrow, ${time}. Select Go on to start.`
const heldRows = (view: Partial<WorkOrdersView> = {}, timeFormat?: '12-hour' | '24-hour', path = LIST) => page(path, { setup: () => {
  fill(HOLDS.map(() => ['queued']), view)()
  const reset = new Date()
  reset.setDate(reset.getDate() + 1)
  reset.setHours(15, 20, 0, 0)
  const held = getState().workAttempts!.map((one, i) => ({ ...one, hold: { id: `hld_${i + 1}`, waits: HOLDS[i]![0], resetsAt: HOLDS[i]![1] ? reset.toISOString() : null } }))
  const runs = held.map(one => ({ ...getState().agentRuns![0]!, id: one.run, state: 'queued' as const, queuedCause: 'plan_limit' as const, queuedReason: 'Waiting for the account’s limit to reset.' }))
  update(s => ({
    workAttempts: held, agentRuns: [...(s.agentRuns ?? []).filter(one => !runs.some(run => run.id === one.id)), ...runs],
    ...(timeFormat && { settings: { ...s.settings, preferences: { ...s.settings.preferences, timeFormat } } }),
  }))
} })
const saysHeld = (time: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const c = within(canvasElement)
  for (const words of [`Waiting for the AI account. Its limit resets tomorrow, ${time}.`, 'One build goes first, to see if the account has room again.', 'The account’s limit was reached. Select Go on to start.', untilReset(time)])
    await waitFor(() => expect(c.getByText(words, { selector: canvasElement.querySelector('.rtable.narrow') ? '.ot-why-under' : '.ot-why > span' })).toBeVisible())
  await expect(c.queryByText('Waiting for the account’s limit to reset.')).toBeNull()
  await expect(c.queryByText('Waiting for a computer')).toBeNull()
}

export const Held: Story = { ...heldRows(), name: 'Builds that wait for the plan say so on their rows', play: saysHeld('3:20 PM') }
export const HeldDark = dark(Held, 'Builds that wait for the plan, dark')
export const HeldIn24Hours: Story = { ...heldRows({}, '24-hour'), name: 'Builds that wait for the plan, with 24-hour time', play: saysHeld('15:20') }
export const HeldBoardIn24Hours: Story = {
  ...heldRows({ show: 'board' }, '24-hour'),
  name: 'Builds that wait for the plan on their cards, with 24-hour time',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getAllByText(/resets tomorrow, 15:20\./)).toHaveLength(2))
    await expect(within(canvasElement).queryByText('Waiting for a computer')).toBeNull()
    await expect(within(canvasElement).queryByText(/3:20 PM/)).toBeNull()
  },
}
export const HeldAt1440: Story = {
  ...inFrame('pages-factory-press--held', 1440, 'Work orders that wait for the plan at 1440 px'),
  name: 'At 1440 px each row says in full what its build waits for',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-press--held', (found: Document) => found.querySelector('.rtable:not(.narrow) .ot-why'))
    await waitFor(() => {
      const said = [...doc.querySelectorAll<HTMLElement>('.ot-why > span:last-child')]
      expect(said).toHaveLength(HOLDS.length)
      expect(said.at(-1)).toHaveTextContent(untilReset('3:20 PM'))
      for (const one of said) expect(one.scrollWidth, one.textContent!).toBeLessThanOrEqual(one.clientWidth)
    })
  },
}
export const HeldAt1024: Story = {
  ...inFrame('pages-factory-press--held', 1024, 'Work orders that wait for the plan at 1024 px'),
  name: 'At 1024 px what a build waits for is read in full by mouse and by keyboard',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-press--held', (found: Document) => found.querySelector('.rtable:not(.narrow) .ot-why'))
    const user = userEvent.setup({ document: doc })
    const tip = () => doc.querySelector('[role=tooltip]')
    const row = doc.querySelector<HTMLElement>(`[data-row="wor-${HOLDS.length}"]`)!
    const why = row.querySelector<HTMLElement>('.ot-why')!
    await waitFor(() => expect(why).toHaveAttribute('tabindex'))
    await user.hover(why)
    await waitFor(() => expect(tip()).toHaveTextContent(untilReset('3:20 PM')))
    await user.unhover(why)
    await waitFor(() => expect(tip()).toBeNull())
    row.focus()
    for (let i = 0; i < 4 && doc.activeElement !== why; i++) await user.tab()
    await expect(doc.activeElement).toBe(why)
    await waitFor(() => expect(tip()).toHaveTextContent(untilReset('3:20 PM')))
  },
}
export const HeldOnAPhone: Story = {
  ...inFrame('pages-factory-press--held', 320, 'Work orders that wait for the plan at 320 px'),
  name: 'Builds that wait for the plan on a phone',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-press--held', (found: Document) => found.querySelector('[data-row]'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
    await waitFor(() => expect(within(doc.body).getByText(untilReset('3:20 PM'), { selector: '.ot-why-under' })).toBeVisible())
    await reasonsFit(doc, HOLDS.length)
  },
}

export const ReasonsBoard: Story = { ...reasons({ show: 'board' }), name: 'Each reason on its card' }
export const ReasonsBoardDark = dark(ReasonsBoard, 'Each reason on its card, dark')
export const ReasonsOnAPhone: Story = {
  ...inFrame('pages-factory-press--reasons', 390, 'Work orders in line at 390 px'),
  name: 'Each reason on a phone',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-press--reasons', (found: Document) => found.querySelector('[data-row]'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
    await waitFor(() => expect(within(doc.body).getByText('The pull request of WO-7 was closed without a merge', { selector: '.ot-why-under' })).toBeVisible())
    await reasonsFit(doc, 6)
  },
}

const insideName = (width: number): Story => ({
  ...inFrame('pages-factory-press--reasons', width, `Work orders in line at ${width} px`),
  name: `At ${width} px nothing leaves the Name cell, and the key is whole`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-press--reasons', (found: Document) => found.querySelector('.rtable:not(.narrow) .ot-why'))
    await waitFor(() => {
      const rows = [...doc.querySelectorAll('.rt-row')]
      expect(rows).toHaveLength(REASONS.length)
      expect(doc.querySelectorAll('.ot-why')).toHaveLength(6)
      for (const row of rows) {
        const key = row.querySelector<HTMLElement>('.ot-key')!
        const said = key.textContent!
        const stage = row.querySelector('.rt-first')!.nextElementSibling!.getBoundingClientRect().left
        const title = row.querySelector('.rt-text')!.getBoundingClientRect()
        const why = row.querySelector<HTMLElement>('.ot-why')
        expect(key.getBoundingClientRect().right, `${said} ends before the stage`).toBeLessThanOrEqual(stage)
        expect(key.scrollWidth, `${said} is whole`).toBeLessThanOrEqual(key.clientWidth)
        expect(title.right, `${said} starts after the title`).toBeLessThanOrEqual(key.getBoundingClientRect().left)
        if (!why) continue
        const box = why.getBoundingClientRect()
        expect(box.right, `the reason of ${said} ends before the stage`).toBeLessThanOrEqual(stage)
        expect(box.right, `the reason of ${said} ends before its key`).toBeLessThanOrEqual(key.getBoundingClientRect().left)
        expect(title.right, `the reason of ${said} starts after the title`).toBeLessThanOrEqual(box.left)
        expect(box.width, `the reason of ${said} has room`).toBeGreaterThanOrEqual(80)
        expect(title.width, `the title of ${said} has room`).toBeGreaterThanOrEqual(80)
      }
    })
  },
})

export const ReasonsAt1440 = insideName(1440)
export const ReasonsAt1024 = insideName(1024)

const LONG_REASON = 'The build can’t start on Studio Mac, because its copy of the repository has work that was never saved. '.repeat(3).trim()

export const ReasonReadInFull: Story = {
  ...list([['ready', { title: LONG, ...waiting({ kind: 'refused', reason: 'repo_unclean', text: LONG_REASON }) }], ['ready', { title: LONG, ...waiting({ kind: 'refused', reason: 'repo_unclean', text: LONG_REASON }) }]]),
  name: 'A reason that is cut is read in full by mouse and by keyboard',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('checkbox', { name: 'Select all' })
    const reasonIn = (row: string) => canvasElement.querySelector<HTMLElement>(`[data-row="${row}"] .ot-why`)!
    await waitFor(() => expect(reasonIn('wor-1')).toHaveAttribute('tabindex', '0'))
    await expect(reasonIn('wor-2'), 'one row at a time is in the way of Tab').toHaveAttribute('tabindex', '-1')
    await userEvent.hover(reasonIn('wor-2'))
    await expect(await screen.findByRole('tooltip')).toHaveTextContent(LONG_REASON)
    await userEvent.unhover(reasonIn('wor-2'))
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    canvasElement.querySelector<HTMLElement>('[data-row="wor-1"]')!.focus()
    for (let i = 0; i < 4 && document.activeElement !== reasonIn('wor-1'); i++) await userEvent.tab()
    await expect(reasonIn('wor-1')).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent(LONG_REASON)
  },
}

export const InLinePage: Story = {
  ...page('/work-order/WO-1', { setup: fill(REASONS) }),
  name: 'The page of a work order in line',
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await expect(next.getByText('In line. Waiting for WO-6 to be merged.')).toBeVisible()
    await userEvent.click(next.getByRole('button', { name: 'Take out of the line' }))
    await waitFor(() => expect(screen.getByText('WO-1 is out of the line')).toBeVisible())
    await waitFor(() => expect(orderOf('WO-1').line).toBeNull())
  },
}
export const InLinePageDark: Story = { ...page('/work-order/WO-1', { setup: fill(REASONS) }), name: 'The page of a work order in line, dark', globals: { theme: 'dark' } }

const ENDED = 'Claude Code is no longer connected, so this was not built. To build it, press Build again.'
const LEFT: Made[] = [
  ['ready', { blockedBy: ['wor-2'], lineEnded: { kind: 'refused', reason: 'connection_ended', text: ENDED } as const }],
  ['delivered'],
  ['ready', { blockedBy: ['wor-2'], ...waiting({ kind: 'merge', orders: ['wor-2'] }) }],
]

export const LeftLine: Story = {
  ...list(LEFT),
  name: 'An order that left the line is ready again and says why',
  play: async ({ canvasElement }) => {
    const row = await within(canvasElement).findByRole('row', { name: /WO-1/ })
    await waitFor(() => expect(within(row).getByText(ENDED, { selector: canvasElement.querySelector('.rtable.narrow') ? '.ot-why-under' : '.ot-why > span' })).toBeVisible())
    await expect(within(row).getByText('Ready')).toBeVisible()
    await expect(within(row).queryByText('In line')).toBeNull()
    await expect(within(await within(canvasElement).findByRole('row', { name: /WO-3/ })).getByText('In line')).toBeVisible()
  },
}
export const LeftLinePage: Story = {
  ...page('/work-order/WO-1', { setup: fill(LEFT) }),
  name: 'The page of a work order that left the line offers Build',
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await waitFor(() => expect(next.getByText(ENDED)).toBeVisible())
    await expect(next.getByRole('button', { name: 'Build' })).toBeVisible()
    await expect(next.queryByRole('button', { name: 'Take out of the line' })).toBeNull()
  },
}

const NO_LINE = { lineEnded: { kind: 'refused', reason: 'connection_ended', text: ENDED } as const }

export const LeftLineMenus: Story = {
  ...list(LEFT),
  name: 'Only the order that waits is counted by Stop all and can be taken out of the line',
  play: async ({ canvasElement }) => {
    const items = async (key: RegExp) => {
      await userEvent.pointer({ keys: '[MouseRight]', target: await within(canvasElement).findByRole('row', { name: key }) })
      const menu = within(await screen.findByRole('menu'))
      const canLeave = !!menu.queryByRole('menuitem', { name: 'Take out of the line' })
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
      return canLeave
    }
    await expect([await items(/WO-1/), await items(/WO-3/)]).toEqual([false, true])
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Work order list options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Stop all…' }))
    await waitFor(() => expect(screen.getByRole('alertdialog', { name: 'Take 1 work order out of the line?' })).toBeVisible())
  },
}

export const LeftLineRoadmap: Story = {
  ...list(LEFT, { show: 'roadmap' }),
  name: 'On the roadmap an order that left the line is not started, and one that waits is in line',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getAllByText('Not started')).toHaveLength(1))
    await expect(within(canvasElement).getAllByText('In line').length).toBeGreaterThan(0)
  },
}

export const FailedRoadmap: Story = {
  ...page(LIST, { setup: () => {
    fill([['failed']], { show: 'roadmap' })()
    update(s => ({ workAttempts: s.workAttempts!.map(one => ({ ...one, reason: 'factory_access_lost' })) }))
  } }),
  name: 'On the roadmap a build that failed is not called not started or in line',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.wob-blocked-by')).toBeVisible())
    await expect(canvasElement.querySelector('.wob-blocked-by')).toHaveTextContent(/^(?!Not started|In line)\S/)
  },
}

export const LeftLineDeliver: Story = {
  ...page('/work-order/WO-1', { setup: fill([['delivery_failed', NO_LINE]]) }),
  name: 'A work order that left the line and could not be delivered offers Deliver again, with the reason',
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await waitFor(() => expect(next.getByRole('button', { name: 'Deliver again' })).toBeVisible())
    await expect(next.getByText(ENDED)).toBeVisible()
    await expect(next.queryByRole('button', { name: 'Take out of the line' })).toBeNull()
  },
}

export const LeftLineReview: Story = {
  ...page('/work-order/WO-1', { setup: () => {
    fill([['failed', NO_LINE]])()
    update(s => ({
      workOrders: s.workOrders!.map(one => ({ ...one, attempts: 2, latestAttempt: `${one.id}:2` })),
      workAttempts: s.workAttempts!.flatMap(one => [{ ...one, state: 'done' as const }, { ...one, id: `${one.order}:2`, n: 2, run: `${one.run}-2` }]),
    }))
  } }),
  name: 'A work order that left the line and has a finished attempt offers its review, with the reason',
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await waitFor(() => expect(next.getByRole('link', { name: 'Review attempt 1' })).toBeVisible())
    await expect(next.getByRole('button', { name: /^Build/ })).toBeVisible()
    await expect(next.getByText(ENDED)).toBeVisible()
  },
}

const BOTH: Made[] = [['review'], ['review'], ['review'], ['running'], ['ready', { blockedBy: ['wor-4'], ...waiting({ kind: 'merge', orders: ['wor-4'] }) }]]

export const AnywayBoth: Story = {
  ...list(BOTH),
  name: 'Build anyway on a row says both reasons first',
  play: async ({ canvasElement }) => {
    const row = await within(canvasElement).findByRole('row', { name: /WO-5/ })
    await userEvent.pointer({ keys: '[MouseRight]', target: row })
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Build anyway…' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Build WO-5 now?' }))
    await waitFor(() => expect(dialog.getByText('Waiting for WO-4 to be merged.')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('3 results wait for your review.')).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Build anyway' })).not.toHaveAttribute('aria-disabled'))
  },
}
export const AnywayBothDark = dark(AnywayBoth, 'Build anyway on a row says both reasons first, dark')

const FULL: Made[] = [['review'], ['review'], ['review'], ['ready'], ['ready']]
const askReviews = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  await openBuild('Build 2 of 5', 'Build 2 of 5 work orders')({ canvasElement })
  const build = screen.getByRole('button', { name: 'Build 2' })
  await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
  await userEvent.click(build)
  return within(await screen.findByRole('dialog', { name: '3 results wait for your review' }))
}

export const ReviewsWait: Story = {
  ...list(FULL),
  name: '3 results wait for your review',
  play: async context => {
    const dialog = await askReviews(context)
    await waitFor(() => expect(dialog.getByText('Review them first, or build anyway.')).toBeVisible())
    await expect(orderOf('WO-4').attempts).toBe(0)
  },
}
export const ReviewsWaitDark = dark(ReviewsWait, '3 results wait for your review, dark')

export const ReviewThem: Story = {
  ...list(FULL),
  name: 'Review them shows only those',
  play: async context => {
    await userEvent.click((await askReviews(context)).getByRole('button', { name: 'Review them' }))
    await waitFor(() => expect(within(context.canvasElement).queryByRole('row', { name: /WO-4/ })).toBeNull())
    await expect(within(context.canvasElement).getByRole('row', { name: /WO-1/ })).toBeVisible()
    await expect(getRoute().path).toBe(LIST)
  },
}

export const BuildOverReviews: Story = {
  ...list(FULL),
  name: 'Build anyway starts them',
  play: async context => {
    await userEvent.click((await askReviews(context)).getByRole('button', { name: 'Build anyway' }))
    await waitFor(() => expect(screen.getByText('2 builds started')).toBeVisible())
    await expect(orderOf('WO-4').attempts).toBe(1)
  },
}

let letAnswer = () => {}
const lostOnce = (call: 'press' | 'stopAll' | 'startAttempt', ids: string[], lost = 1) => () => {
  const all = factoryApi() as unknown as Record<typeof call, (...args: never[]) => Promise<unknown>>
  const before = all[call]
  const answer = new Promise<void>(resolve => { letAnswer = resolve })
  ids.length = 0
  all[call] = async (...args) => {
    const { requestId } = args.at(-1) as unknown as { requestId: string }
    ids.push(requestId)
    if (ids.length < lost) return before(...args)
    if (ids.length === lost) {
      await before(...args)
      throw new ApiError({ code: 'network', message: '', status: 0 })
    }
    await answer
    return before(...args)
  }
  return () => { all[call] = before }
}
const seeNoAnswer = () => waitFor(() => expect(screen.getByText(/^No answer from Legan yet/)).toBeVisible())
const answerNow = () => {
  window.dispatchEvent(new Event('online'))
  letAnswer()
}

const pressIds: string[] = []
const pressLost: Story['play'] = async context => {
  await openBuild('Build', 'Build 3 work orders')(context)
  const build = screen.getByRole('button', { name: 'Build 3' })
  await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
  await userEvent.click(build)
}

export const PressLost: Story = {
  ...page(LIST, { setup: fill(READY), beforeEach: lostOnce('press', pressIds) }),
  name: 'A lost answer asks again with the same id, and builds once',
  play: async context => {
    await pressLost!(context)
    await waitFor(() => expect(screen.getByText('Build 0 of 3')).toBeInTheDocument())
    await seeNoAnswer()
    await expect(screen.getByRole('dialog', { name: 'Build 3 work orders' })).toBeVisible()
    await expect(screen.queryByText('3 builds started')).toBeNull()
    answerNow()
    await waitFor(() => expect(screen.getByText('3 builds started')).toBeVisible())
    await expect(pressIds).toHaveLength(2)
    await expect(pressIds[0]).toBe(pressIds[1])
    await expect(getState().workOrders!.map(one => one.attempts)).toEqual([1, 1, 1])
  },
}

const anywayIds: string[] = []
export const ReviewsWaitLost: Story = {
  ...page(LIST, { setup: fill(FULL), beforeEach: lostOnce('press', anywayIds, 2) }),
  name: 'Build anyway keeps its question until the answer comes',
  play: async context => {
    await userEvent.click((await askReviews(context)).getByRole('button', { name: 'Build anyway' }))
    await waitFor(() => expect(orderOf('WO-4').attempts).toBe(1))
    await seeNoAnswer()
    await expect(screen.getByRole('dialog', { name: '3 results wait for your review' })).toBeVisible()
    answerNow()
    await waitFor(() => expect(screen.getByText('2 builds started')).toBeVisible())
    await expect(anywayIds).toHaveLength(3)
    await expect(anywayIds[1]).toBe(anywayIds[2])
    await expect([orderOf('WO-4').attempts, orderOf('WO-5').attempts]).toEqual([1, 1])
  },
}

const nowIds: string[] = []
export const NowLost: Story = {
  ...page('/work-order/WO-5', { setup: fill(BOTH), beforeEach: lostOnce('startAttempt', nowIds) }),
  name: 'Build anyway for one work order keeps its reasons until the answer comes',
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await userEvent.click(next.getByRole('button', { name: 'Build anyway…' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Build WO-5 now?' }))
    const build = dialog.getByRole('button', { name: 'Build anyway' })
    await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(build)
    await waitFor(() => expect(orderOf('WO-5').attempts).toBe(1))
    await seeNoAnswer()
    await expect(screen.getByRole('dialog', { name: 'Build WO-5 now?' })).toBeVisible()
    await waitFor(() => expect(dialog.getByText('Waiting for WO-4 to be merged.')).toBeVisible())
    answerNow()
    await waitFor(() => expect(screen.getByText('1 build started')).toBeVisible())
    await expect(nowIds).toHaveLength(2)
    await expect(nowIds[0]).toBe(nowIds[1])
    await expect(orderOf('WO-5').attempts).toBe(1)
  },
}

const someIds: string[] = []
const refuseThird = () => {
  const all = factoryApi()
  const before = all.press
  all.press = async input => ({ ...await before({ ...input, orders: input.orders.slice(0, 2) }), refused: [{ order: 'wor-3', reason: 'machine_offline', text: 'Studio Mac is offline. Turn it on, or choose another computer.' }] })
  const answered = lostOnce('press', someIds)()
  return () => {
    answered()
    all.press = before
  }
}
export const SomeRefusedLost: Story = {
  ...page(LIST, { setup: fill(READY), beforeEach: refuseThird }),
  name: 'After a lost answer the ones that didn’t start are still named',
  play: async context => {
    await pressLost!(context)
    await waitFor(() => expect(screen.getByText('Build 1 of 3')).toBeInTheDocument())
    await seeNoAnswer()
    await expect(screen.getByRole('dialog', { name: 'Build 3 work orders' })).toBeVisible()
    answerNow()
    const dialog = within(await screen.findByRole('dialog', { name: '1 work order didn’t start' }))
    await waitFor(() => expect(dialog.getByText('WO-3: Studio Mac is offline. Turn it on, or choose another computer.')).toBeVisible())
    await waitFor(() => expect(screen.getByText('2 builds started')).toBeVisible())
    await expect(someIds[0]).toBe(someIds[1])
    await expect(attemptsOf()).toEqual([1, 1, 0])
  },
}

let loseIt = () => {}
const lostLater = (call: 'press' | 'stopAll') => () => {
  const all = factoryApi() as unknown as Record<typeof call, (...args: never[]) => Promise<unknown>>
  const before = all[call]
  const held = new Promise<void>(resolve => { loseIt = resolve })
  all[call] = async (...args) => {
    await before(...args)
    await held
    throw new ApiError({ code: 'network', message: '', status: 0 })
  }
  return () => { all[call] = before }
}
const closeThenLose = async (role: 'dialog' | 'alertdialog', button: 'Cancel' | 'Close') => {
  await userEvent.click(await within(screen.getByRole(role)).findByText(button, { selector: 'button' }))
  await waitFor(() => expect(screen.queryByRole(role)).toBeNull())
  loseIt()
  await waitFor(() => expect(screen.getByText('The list shows what happened')).toBeVisible())
  await expect(screen.queryByText(/Nothing changed/)).toBeNull()
}

export const ClosedWhileSaving: Story = {
  ...page(LIST, { setup: fill(READY), beforeEach: slowSave }),
  name: 'Closed while the edits are saved, nothing is sent and nothing changed',
  play: async context => {
    await openBuild('Build', 'Build 3 work orders')(context)
    const build = screen.getByRole('button', { name: 'Build 3' })
    await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
    standIn.waitMs = 500
    editRecord('workOrders', orderOf('WO-1').id, { outOfScope: 'Refunds.' })
    await userEvent.click(build)
    await userEvent.click(await within(screen.getByRole('dialog')).findByText('Cancel', { selector: 'button' }))
    await waitFor(() => expect(screen.getByText('Nothing changed')).toBeVisible())
    await expect(presses).toBe(0)
    await expect(attemptsOf()).toEqual([0, 0, 0])
    await expect(orderOf('WO-1').outOfScope).toBe('Refunds.')
  },
}

export const ClosedThenLost: Story = {
  ...page(LIST, { setup: fill(READY), beforeEach: lostLater('press') }),
  name: 'Closed before the answer is lost, the list shows what happened',
  play: async context => {
    await pressLost!(context)
    await waitFor(() => expect(attemptsOf()).toEqual([1, 1, 1]))
    await closeThenLose('dialog', 'Cancel')
  },
}

const never = (call: 'press' | 'stopAll') => () => {
  const all = factoryApi() as unknown as Record<typeof call, () => Promise<unknown>>
  const before = all[call]
  all[call] = async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) }
  return () => { all[call] = before }
}

export const NoAnswer: Story = {
  ...page(LIST, { setup: fill(READY), beforeEach: never('press') }),
  name: 'No answer yet',
  play: async context => {
    await pressLost!(context)
    await seeNoAnswer()
  },
}
export const NoAnswerDark = dark(NoAnswer, 'No answer yet, dark')

const BUSY: Made[] = [['running'], ['queued'], ['needs_input'], ['review'], ['ready', { blockedBy: ['wor-1'], ...waiting({ kind: 'merge', orders: ['wor-1'] }) }]]
const askStop = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Work order list options' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Stop all…' }))
  return within(await screen.findByRole('alertdialog', { name: 'Stop 3 builds?' }))
}

export const StopAll: Story = {
  ...list(BUSY),
  name: 'Stop all says how many stop',
  play: async context => {
    const dialog = await askStop(context)
    await waitFor(() => expect(dialog.getByText(/1 more work order leaves the line\..*Results that are finished stay\./)).toBeVisible())
  },
}
export const StopAllDark = dark(StopAll, 'Stop all says how many stop, dark')

const stopIds: string[] = []
export const StopLost: Story = {
  ...page(LIST, { setup: fill(BUSY), beforeEach: lostOnce('stopAll', stopIds) }),
  name: 'Stop all says stopped only after an answer',
  play: async context => {
    const dialog = await askStop(context)
    await userEvent.click(dialog.getByRole('button', { name: 'Stop all' }))
    await seeNoAnswer()
    await expect(screen.queryByText(/ stopped/)).toBeNull()
    answerNow()
    await waitFor(() => expect(screen.getByText('3 stopped, 1 out of the line')).toBeVisible())
    await expect(stopIds).toHaveLength(2)
    await expect(stopIds[0]).toBe(stopIds[1])
    await expect(orderOf('WO-4').stage).toBe('review')
    await expect(orderOf('WO-5').line).toBeNull()
  },
}

export const StopNoAnswer: Story = {
  ...page(LIST, { setup: fill(BUSY), beforeEach: never('stopAll') }),
  name: 'Stop all without an answer yet',
  play: async context => {
    const dialog = await askStop(context)
    await userEvent.click(dialog.getByRole('button', { name: 'Stop all' }))
    await waitFor(() => expect(dialog.getByText(/Some builds may still run until it answers\.$/)).toBeVisible())
  },
}
export const StopNoAnswerDark = dark(StopNoAnswer, 'Stop all without an answer yet, dark')

export const StopClosedThenLost: Story = {
  ...page(LIST, { setup: fill(BUSY), beforeEach: lostLater('stopAll') }),
  name: 'Stop all closed before the answer is lost, the list shows what happened',
  play: async context => {
    const dialog = await askStop(context)
    await userEvent.click(dialog.getByRole('button', { name: 'Stop all' }))
    await waitFor(() => expect(orderOf('WO-5').line).toBeNull())
    await closeThenLose('alertdialog', 'Close')
  },
}

export const NothingToStop: Story = {
  ...list(READY),
  name: 'Stop all is there only while something runs or waits',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('row', { name: /WO-1/ })
    await expect(c.queryByRole('button', { name: 'Work order list options' })).toBeNull()
    patch('workOrders', 'wor-1', waiting({ kind: 'reviews', count: 0 }))
    await expect(await c.findByRole('button', { name: 'Work order list options' })).toBeVisible()
  },
}

export const HeldSearch: Story = {
  ...heldRows({}, undefined, '/factory/invoices/search?q=Export'),
  name: 'Search names the AI account a build waits for',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('WO-1, Waiting for the AI account')).toBeVisible()
  },
}

const stopped = (removed = false) => () => {
  fill([['delivered', { latestDelivery: 'd' }], ['ready', { blockedBy: ['wor-1'], ...waiting({ kind: 'merge', orders: ['wor-1'] }) }]])()
  const endedAt = new Date(Date.now() - (removed ? 1 : 15) * 86_400_000).toISOString()
  const repository = orderOf('WO-1').repository!
  const head = 'a'.repeat(40), branch = 'legan/export'
  update({ workDeliveries: [{
    id: 'd', order: 'wor-1', attempt: 'wor-1:2', n: 1, run: 'run-d', state: 'delivered', repository, head, branch, startedAt: endedAt, endedAt, reason: null, error: null,
    pullRequest: { url: 'https://' + repository + '/pull/7', title: TITLES[0]!, number: 7, state: 'open', head, branch, seenAt: endedAt },
    ...(removed && { unseen: { reason: 'machine_revoked', at: endedAt, error: '' } }),
  }] })
}

export const CheckAfterTwoWeeks: Story = {
  ...page('/work-order/WO-2', { setup: stopped() }),
  name: 'Check GitHub after 14 days',
  play: async ({ canvasElement }) => {
    const next = await within(canvasElement).findByRole('region', { name: 'Next step' })
    await expect(next).toHaveTextContent('14 days and has stopped')
    await expect(within(canvasElement).getByText('Legan stopped checking if #7 is merged', { exact: false, selector: '.wo-waits > li' })).toBeVisible()
    await expect(within(next).getByRole('link', { name: 'Open WO-1' })).toHaveAttribute('href', expect.stringContaining('/work-order/WO-1'))
  },
}

export const RemovedComputer: Story = {
  ...page('/work-order/WO-2', { setup: stopped(true) }),
  name: 'The computer that delivered the earlier work order was removed',
  play: async ({ canvasElement }) => {
    const next = await within(canvasElement).findByRole('region', { name: 'Next step' })
    await expect(next).toHaveTextContent('The computer that delivered WO-1 was removed')
    await expect(within(next).getByRole('button', { name: 'Build anyway…' })).toBeVisible()
  },
}

export const StoppedRow: Story = {
  ...page(LIST, { setup: stopped() }),
  name: 'A waiting row says when the merge checks end',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText('Legan no longer checks if WO-1 is merged', { selector: canvasElement.querySelector('.rtable.narrow') ? '.ot-why-under' : '.ot-why > span' })).toBeVisible())
  },
}

export const HeldRelation: Story = {
  ...heldRows({}, undefined, '/requirement/REQ-1'),
  name: 'A requirement names the AI account its linked builds wait for',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Relations' }))
    const pane = await canvas.findByRole('complementary', { name: 'Relations' })
    await expect(pane).toHaveTextContent('WO-1, Waiting for the AI account')
    await expect(pane).not.toHaveTextContent(/Go on|resets/)
  },
}

export const RemovedRow: Story = {
  ...StoppedRow,
  ...page(LIST, { setup: stopped(true) }),
  name: 'A waiting row when the computer that delivered was removed',
}

const UNSEEN: Made[] = [['accepted', { repository: 'git.example.com/kestrel/client-portal' }], ['ready', { blockedBy: ['wor-1'], ...waiting({ kind: 'unseen', orders: ['wor-1'] }) }]]

export const UnseenRow: Story = {
  ...list(UNSEEN),
  name: 'A waiting row when Legan can’t see the merge',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText('Legan can’t see whether WO-1 was merged. If so, build anyway.', { selector: canvasElement.querySelector('.rtable.narrow') ? '.ot-why-under' : '.ot-why > span' })).toBeVisible())
    await userEvent.pointer({ keys: '[MouseRight]', target: within(canvasElement).getByRole('row', { name: /WO-2/ }) })
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Build anyway…' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Build WO-2 now?' }))
    await waitFor(() => expect(dialog.getByText('Check that the default branch contains the work you need before building.')).toBeVisible())
  },
}
