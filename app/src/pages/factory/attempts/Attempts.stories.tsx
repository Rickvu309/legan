import { FACTORY_ACCESS_WORDS } from '../../../lib/presentation.ts'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Hub, WorkHold } from '../../../../../shared/index.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { ApiError } from '../../../lib/remote/index.ts'
import { factoryApi, standIn } from '../api.ts'
import { nowMs } from '../kit/clock.ts'
import { editRecord } from '../kit/useEdits.ts'
import { sampleOrder } from '../work-orders/samples.ts'
import { SAFE_AFTER_MS } from './useBuild.tsx'
import { ORDER, TARGET, THERE, answersAtOnce, at, attempt, check, evidence, review, show, slowAnswers, type Scene } from './samples.ts'

const meta = {
  title: 'Pages/Work order attempts',
  id: 'pages-attempts',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: () => () => { answersAtOnce(); Object.assign(standIn, { reachable: true, refusesEdits: false, waitMs: 0 }) },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const scene = (next: Scene | (() => Scene), path = '/work-order/WO-1') => page(path, { setup: () => show(typeof next === 'function' ? next() : next) })
const phone = (story: string): Story => inFrame(`pages-attempts--${story}`, 320, 'Attempts on a phone')
const attempts = () => getState().workAttempts!
const card = async (canvas: HTMLElement, n: number) => within(await within(canvas).findByRole('article', { name: `Attempt ${n}` }))
const side = async (canvas: HTMLElement) => within(await within(canvas).findByRole('region', { name: 'Next step' }))

async function resizeOrder(canvas: HTMLElement, control: HTMLElement) {
  const record = canvas.querySelector<HTMLElement>('.wo-record')!
  if (record.hasAttribute('data-inline')) return
  record.style.width = '390px'
  await waitFor(() => expect(record).toHaveAttribute('data-inline'))
  await expect(control).toBeVisible()
  record.style.removeProperty('width')
  await waitFor(() => expect(record).not.toHaveAttribute('data-inline'))
  await expect(control).toBeVisible()
}

const asked = 'Some clients have no time zone. Should I use Asia/Ho_Chi_Minh for them, or skip them?'
const summary = 'Added an hourly job that emails a client three days before an invoice is due. Reminders are claimed in a new table, so a second run sends nothing.'
const lintLog = 'server/jobs/invoiceReminders.ts:2:10  error  ‘retry’ is never used\n\n1 problem'
const first = () => attempt(1, 'done', { review: 'rvw-1', evidence: evidence({ checks: [check('Types', 'passed'), check('Lint', 'failed', { durationMs: 4000, log: lintLog })] }) })
const feedback = [{ attempt: 1, note: 'An invoice paid this morning still got the email.', unmet: ['No email goes out for an invoice that is paid or void.'] }]
const second = (state: Parameters<typeof attempt>[1], more: Parameters<typeof attempt>[2] = {}) => attempt(2, state, { feedback, builtOn: { attempt: 1, how: 'commit' }, ...more })

export const NextStepByKeyboard: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const title = await canvas.findByRole('textbox', { name: 'Work order title' })
    const record = canvasElement.querySelector<HTMLElement>('.wo-record')!
    const next = await canvas.findByRole('region', { name: 'Next step' })
    const build = await within(next).findByRole('button', { name: 'Build' })
    await waitFor(() => expect(build).toBeEnabled())
    for (const width of [800, 390]) {
      record.style.width = `${width}px`
      await waitFor(() => expect(record.hasAttribute('data-inline')).toBe(width === 390))
      await expect(title.nextElementSibling?.querySelector('.wo-next')).toBe(next)
      await userEvent.click(title)
      await userEvent.tab()
      await expect(build).toHaveFocus()
    }
    record.style.removeProperty('width')
  },
}

export const OrderMenus: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: /^Assignee:/ }))
    const search = await screen.findByRole('textbox', { name: 'Search…' })
    await userEvent.type(search, 'Alex')
    await resizeOrder(canvasElement, search)
    await expect(search).toHaveValue('Alex')
    await expect(search).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    const more = canvas.queryByRole('button', { name: 'All properties' })
    if (more?.getAttribute('aria-expanded') === 'false') await userEvent.click(more)
    await userEvent.click(await canvas.findByRole('button', { name: /^Computer:/ }))
    await resizeOrder(canvasElement, await screen.findByRole('menu', { name: 'Computer' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await canvas.findByRole('button', { name: 'Change blueprint' }))
    await resizeOrder(canvasElement, await screen.findByRole('menu', { name: 'Blueprint' }))
    await userEvent.keyboard('{Escape}')
  },
}

export const Ready: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => {
    standIn.waitMs = 150
    const next = await side(canvasElement)
    const build = await next.findByRole('button', { name: 'Build' })
    await waitFor(() => expect(build).toBeEnabled())
    await expect(within(canvasElement).getByText('Starts attempt 1 on Studio Mac.')).toBeVisible()
    await userEvent.dblClick(build)
    await card(canvasElement, 1)
    await new Promise(resolve => setTimeout(resolve, 400))
    await expect(attempts()).toHaveLength(1)
    await expect(attempts()[0]!.state).toBe('queued')
    await expect(next.getByRole('button', { name: 'Stop' })).toBeVisible()
  },
}

export const BuildOffline: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    const build = await next.findByRole('button', { name: 'Build' })
    await waitFor(() => expect(build).toBeEnabled())
    standIn.reachable = false
    await userEvent.click(build)
    await waitFor(() => expect(screen.getByText('No answer from Legan')).toBeVisible())
    await expect(attempts()).toHaveLength(0)
    standIn.reachable = true
    await waitFor(() => expect(build).toBeEnabled())
    await userEvent.click(build)
    await waitFor(() => expect(attempts()).toHaveLength(1))
  },
}

const waitsFor = (stage: 'ready' | 'canceled', asks: RegExp): Story => ({
  ...page('/work-order/WO-1', { setup: () => {
    show({ stage: 'ready', order: { blockedBy: ['wor-2'] } })
    update(s => ({ workOrders: [...s.workOrders!, sampleOrder(2, stage)] }))
  } }),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    const build = await next.findByRole('button', { name: 'Build' })
    await waitFor(() => expect(build).toBeEnabled())
    await userEvent.click(build)
    const dialog = within(await screen.findByRole('dialog', { name: 'Build WO-1 before what it waits for?' }))
    await waitFor(() => expect(dialog.getByText(asks)).toBeVisible())
    await expect(attempts()).toHaveLength(0)
    await userEvent.click(dialog.getByRole('button', { name: 'Build anyway' }))
    await waitFor(() => expect(attempts()).toHaveLength(1))
    await expect(attempts()[0]!.startedBefore).toEqual(['wor-2'])
  },
})

export const BuildAnyway: Story = { ...waitsFor('ready', /isn’t delivered yet/), name: 'Build anyway starts a work order before the one it waits for' }

export const BuildAnywayAfterACancel: Story = { ...waitsFor('canceled', /WO-1 waits for WO-2/), name: 'A work order that waits for a canceled one asks before it starts' }

export const Blocked: Story = {
  ...scene({ stage: 'ready', computers: { status: 'offline' } }),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await expect(await within(canvasElement).findByText(/Studio Mac has been offline since/)).toBeVisible()
    await expect(next.getByRole('button', { name: 'Build' })).toHaveAttribute('aria-disabled', 'true')
  },
}

const studioIs = (status: 'online' | 'offline') => update(s => ({ computers: s.computers!.map(one => one.id === 'studio' ? { ...one, status, lastSeenAt: at(3) } : one) }))
const later = () => new Promise(resolve => setTimeout(resolve, 300))

async function pressWhileChecking(canvas: HTMLElement, status: 'online' | 'offline' = 'online') {
  const build = await (await side(canvas)).findByRole('button', { name: 'Build' })
  await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
  await later()
  const arrive = slowAnswers()
  studioIs(status)
  await later()
  await userEvent.click(build)
  await waitFor(() => expect(build, 'the press is waiting').toHaveAttribute('aria-busy', 'true'))
  await expect(attempts()).toHaveLength(0)
  return arrive
}

export const PressWhenTheComputerIsBack: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'failed', { reason: 'disk_full' })], computers: { status: 'offline' } }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/Studio Mac has been offline since/)).toBeVisible()
    const arrive = slowAnswers()
    studioIs('online')
    await later()
    const again = (await side(canvasElement)).getByRole('button', { name: 'Build again' })
    await userEvent.dblClick(again)
    await waitFor(() => expect(again, 'the press is waiting').toHaveAttribute('aria-busy', 'true'))
    await expect(attempts()).toHaveLength(1)
    arrive()
    await card(canvasElement, 2)
    await later()
    await expect(attempts().map(({ n, state }) => [n, state])).toEqual([[1, 'failed'], [2, 'queued']])
  },
}

export const PressWaits: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => { await pressWhileChecking(canvasElement) },
}

export const PressThenBlocked: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => {
    const arrive = await pressWhileChecking(canvasElement, 'offline')
    arrive()
    await waitFor(() => expect(screen.getAllByText(/^Studio Mac has been offline since/), 'beside the button and as an answer to the press').toHaveLength(2))
    await later()
    await expect(attempts()).toHaveLength(0)
  },
}

export const PressThenAnotherChoice: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => {
    const arrive = await pressWhileChecking(canvasElement)
    patch('workOrders', ORDER, { target: { machine: 'desk', account: 'a-desk', model: null } })
    await waitFor(() => expect(screen.getByText('The page changed, so nothing was built.')).toBeVisible())
    arrive()
    await later()
    await expect(attempts()).toHaveLength(0)
  },
}

export const PressThenLeft: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => {
    const arrive = await pressWhileChecking(canvasElement)
    navigate('/work-orders')
    await waitFor(() => expect(screen.getByText('The page changed, so nothing was built.')).toBeVisible())
    arrive()
    await later()
    await expect(attempts()).toHaveLength(0)
  },
}

export const PressInCheckSetup: Story = {
  ...scene({ stage: 'ready' }),
  play: async ({ canvasElement }) => {
    await userEvent.click(await (await side(canvasElement)).findByRole('button', { name: 'Check setup' }))
    const build = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Build' })
    await waitFor(() => expect(build).not.toHaveAttribute('aria-disabled'))
    await later()
    const arrive = slowAnswers()
    studioIs('online')
    await later()
    await userEvent.click(build)
    await waitFor(() => expect(build, 'the press is waiting').toHaveAttribute('aria-busy', 'true'))
    arrive()
    await waitFor(() => expect(attempts()).toHaveLength(1))
  },
}

export const Queued: Story = {
  ...scene({ stage: 'queued', attempts: [attempt(1, 'queued')], steps: { 'run-1': { claimed: null, run: { queuedCause: 'chosen_offline', queuedReason: '“Studio Mac” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.' } } } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Waiting for a computer')).toBeVisible()
    await expect(one.getByText(/“Studio Mac” is offline/)).toBeVisible()
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(one.getByText('You stopped this build before it started, so nothing was written.')).toBeVisible())
  },
}
export const QueuedOnAPhone: Story = phone('queued')

const held = (waits: WorkHold['waits'], resetsAt?: () => string) => scene(() => ({ stage: 'queued', attempts: [attempt(1, 'queued', { hold: { id: 'hld_1', waits, resetsAt: resetsAt?.() ?? null } })], steps: { 'run-1': { claimed: null, run: { queuedCause: 'plan_limit', queuedReason: 'Waiting for the account’s limit to reset.' } } } }))

const STARTS = 'Starting on Studio Mac. What the agent does shows here as it works.'
const EVERY = 'Go on ends this wait for all builds. Another limit can still keep some waiting.'
const heldOnAPhone = (story: string): Story => ({
  ...phone(story),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-attempts--${story}`, (found: Document) => found.querySelector('.fac-at-quiet button'))
    const button = within(await within(doc.body).findByRole('article', { name: 'Attempt 1' })).getByRole('button', { name: 'Go on' })
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
    const quiet = button.closest<HTMLElement>('.fac-at-quiet')!
    await expect(button.previousElementSibling).toHaveTextContent(EVERY)
    await expect(button.offsetWidth, 'Go on is as wide as its words').toBeLessThan(quiet.clientWidth / 2)
    const { left, right } = quiet.getBoundingClientRect()
    for (const one of quiet.children) {
      const box = one.getBoundingClientRect()
      expect(box.left, one.textContent!).toBeGreaterThanOrEqual(left)
      expect(box.right, one.textContent!).toBeLessThanOrEqual(right)
      expect(one.scrollWidth, one.textContent!).toBeLessThanOrEqual(one.clientWidth + 1)
    }
    button.closest('article')!.scrollIntoView({ block: 'center' })
    await expect(button.getBoundingClientRect().bottom).toBeLessThanOrEqual(doc.documentElement.clientHeight)
  },
})

const saysPlan = async (one: Awaited<ReturnType<typeof card>>) => {
  await expect(one.getByRole('status')).toHaveTextContent('Waiting for the AI account')
  const button = one.getByRole('button', { name: 'Go on' })
  await expect(button.offsetWidth, 'Go on is as wide as its words').toBeLessThan(button.parentElement!.clientWidth / 4)
  await expect(button.previousElementSibling).toHaveTextContent(EVERY)
}

export const WaitsForThePlan: Story = {
  ...held('reset', () => new Date(Date.now() + 3_600_000).toISOString()),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText(/^Waiting for the AI account\. Its limit resets (today|tomorrow), /)).toBeVisible()
    await saysPlan(one)
    await expect((await side(canvasElement)).getByText('Waiting for the AI account.')).toBeVisible()
  },
}
export const WaitsForThePlanOnAPhone: Story = heldOnAPhone('waits-for-the-plan')
export const WaitsWhileOneTries: Story = {
  ...held('trial'),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 1)).getByText('One build goes first, to see if the account has room again.')).toBeVisible()
  },
}
export const WaitsForGoOn: Story = {
  ...held('go_on'),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('The account’s limit was reached, and Legan doesn’t know when it ends. Select Go on to start.')).toBeVisible()
    await userEvent.click(one.getByRole('button', { name: 'Go on' }))
    await waitFor(() => expect(one.getByText(STARTS)).toBeVisible())
    await expect(one.queryByRole('button', { name: 'Go on' })).toBeNull()
    await expect(one.queryByText(EVERY)).toBeNull()
    await expect(one.getByRole('status')).toHaveTextContent('Starting')
  },
}
const tomorrowAt = (hour: number, minute: number): string => {
  const day = new Date()
  day.setDate(day.getDate() + 1)
  day.setHours(hour, minute, 0, 0)
  return day.toISOString()
}
export const WaitsForGoOnBeforeTheReset: Story = {
  ...held('go_on', () => tomorrowAt(15, 20)),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('The account’s limit resets tomorrow, 3:20 PM. Select Go on to start.')).toBeVisible()
    await saysPlan(one)
    await expect(one.getByRole('button', { name: 'Go on' })).toBeEnabled()
  },
}
export const WaitsForGoOnBeforeTheResetOnAPhone: Story = heldOnAPhone('waits-for-go-on-before-the-reset')
export const GoOnRefused: Story = {
  ...held('go_on'),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    const words = 'The account’s limit was reached, and Legan doesn’t know when it ends. Select Go on to start.'
    standIn.reachable = false
    await userEvent.click(await one.findByRole('button', { name: 'Go on' }))
    await waitFor(() => expect(screen.getByText('No answer from Legan')).toBeVisible())
    await expect(screen.queryByText('This wait is over')).toBeNull()
    await expect(one.getByText(words)).toBeVisible()
    await expect(attempts()[0]!.hold).toMatchObject({ id: 'hld_1', waits: 'go_on' })
    standIn.reachable = true
    await userEvent.click(one.getByRole('button', { name: 'Go on' }))
    await waitFor(() => expect(one.queryByText(words)).toBeNull())
    await expect(one.getByText(STARTS)).toBeVisible()
  },
}

export const Running: Story = {
  ...scene({ stage: 'running', attempts: [attempt(1, 'running', { target: THERE, startedAt: at(2, 10) })], steps: { 'run-1': { run: { claimedAt: new Date(nowMs() - 373_000).toISOString() } } } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByRole('timer', { name: 'Time worked' })).toHaveTextContent(/^6:1\d$/)
    await expect(one.getByText(/Studio Mac, Claude Code on Workstation/)).toBeVisible()
    await waitFor(() => expect(one.getByText(/Runs npm test/)).toBeVisible())
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(one.getByText(/^You stopped this build\. Its unfinished code is kept on Studio Mac until /)).toBeVisible())
    await expect(one.queryByText('Building')).toBeNull()
    await expect(one.queryByRole('button', { name: 'Continue' })).toBeNull()
  },
}
export const RunningOnAPhone: Story = phone('running')

const told = (labels: readonly string[]) => {
  const [session] = getState().agentSessions.filter(one => one.id === attempts()[0]!.session)
  const run = attempts()[0]!.run
  update(s => ({ agentSessions: s.agentSessions.map(one => one.id !== session!.id ? one : { ...one, runs: one.runs.map(found => ({ ...found, state: 'running' as const })), activities: [...one.activities.filter(activity => activity.type === 'prompt'), ...labels.map((label, i) => ({ id: `told-${i}`, runId: run, at: at(2, 11), type: 'action' as const, action: { tool: label.startsWith('Edited') ? 'Edit' : 'Read', label, detail: '', state: 'done' as const } }))] }) }))
}

export const StartsThenBuilds: Story = {
  ...scene({ stage: 'queued', attempts: [attempt(1, 'queued')], steps: { 'run-1': { claimed: null } } }),
  name: 'A build the computer is about to take says it is starting, and says building from its first step',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const one = await card(canvasElement, 1)
    const next = await side(canvasElement)
    await expect(one.getByText('Starting')).toBeVisible()
    await expect(next.getByText('Starting on Studio Mac. You can leave this page.')).toBeVisible()
    await expect(canvas.queryByText(/Waiting for/)).toBeNull()
    patch('agentRuns', 'run-1', { state: 'running', claimedAt: at(2, 10) })
    patch('workAttempts', 'wor-1:1', { state: 'running' })
    patch('workOrders', 'wor-1', { stage: 'running' })
    await expect(one.getByText('Starting')).toBeVisible()
    await expect(canvas.queryByText('Building')).toBeNull()
    told(['Read server/jobs/schedule.ts'])
    await waitFor(() => expect(one.getByText('Building')).toBeVisible())
    await waitFor(() => expect(one.getByText('Reads schedule.ts')).toBeVisible())
    told(['Read server/jobs/schedule.ts', 'Edited app/styles/hero.css'])
    await waitFor(() => expect(one.getByText('Edits hero.css')).toBeVisible())
    await expect(one.getByRole('button', { name: /^Read 1 file, edited 1 file/ })).toHaveAttribute('aria-expanded', 'false')
  },
}

export const BuildComesIntoView: Story = {
  ...scene({ stage: 'ready', order: { body: Array.from({ length: 24 }, (_, i) => ({ id: `b${i}`, type: 'p' as const, text: 'Add the hourly job that picks invoices due in three days and sends one email for each.' })) } }),
  name: 'After Build the attempt comes into view and the focus stays where it was',
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    const build = await next.findByRole('button', { name: 'Build' })
    await waitFor(() => expect(build).toBeEnabled())
    await new Promise(done => setTimeout(done, SAFE_AFTER_MS))
    await userEvent.click(build)
    const started = await within(canvasElement).findByRole('article', { name: 'Attempt 1' })
    await waitFor(() => expect(started.getBoundingClientRect().top).toBeLessThan(innerHeight - 200), { timeout: 3000 })
    await expect(started.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    await expect(started.contains(document.activeElement)).toBe(false)
  },
}

export const AnswerFromHome: Story = {
  ...page('/factory/invoices', { setup: () => show({ stage: 'needs_input', attempts: [attempt(1, 'waiting_input')], steps: { 'run-1': { end: asked } }, order: { body: Array.from({ length: 24 }, (_, i) => ({ id: `b${i}`, type: 'p' as const, text: 'Add the hourly job that picks invoices due in three days and sends one email for each.' })) } }) }),
  name: 'Answer the agent on Home opens the work order in the answer field',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('link', { name: /Answer the agent/ }))
    const box = await canvas.findByRole('textbox', { name: 'Your answer' }, { timeout: 5000 })
    await waitFor(() => expect(box).toHaveFocus(), { timeout: 3000 })
    await expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight)
  },
}

export const GettingTheCode: Story = {
  ...scene({ stage: 'running', attempts: [first(), second('running', { target: THERE, builtOn: { attempt: 1, how: 'commit', computer: 'Workstation', coming: true } })], reviews: [review(1, 'changes_requested')], steps: { 'run-2': { steps: ['Getting the code of attempt 1'], detail: '9.0 MB so far' } } }),
  play: async ({ canvasElement }) => {
    const two = await card(canvasElement, 2)
    await waitFor(() => expect(two.getByText(/Getting the code of attempt 1/)).toBeVisible())
    await expect(two.getByText(/9\.0 MB so far/)).toBeVisible()
    await expect(two.queryByText(/Built on what attempt 1 changed/)).toBeNull()
  },
}

export const StartedFromTheReport: Story = {
  ...scene({ stage: 'review', attempts: [first(), second('done', { summary, builtOn: { attempt: 1, how: 'summary', computer: 'Workstation', why: 'proxy_off' } })], reviews: [review(1, 'changes_requested')], steps: { 'run-2': { end: summary } } }),
  play: async ({ canvasElement }) => {
    const two = await card(canvasElement, 2)
    const line = two.getByText('Started again from the default branch, with attempt 1’s report, because the proxy was off on Workstation.')
    await expect(line).toBeVisible()
    line.scrollIntoView({ block: 'center' })
  },
}

export const Question: Story = {
  ...scene({ stage: 'needs_input', attempts: [attempt(1, 'waiting_input')], steps: { 'run-1': { end: asked } } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await waitFor(() => expect(one.getByText(asked)).toBeVisible())
    await userEvent.click(one.getByRole('button', { name: 'Reply to this question' }))
    await expect(one.getByRole('textbox', { name: 'Your answer' })).toHaveFocus()
    await userEvent.tab()
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Answer' }))
    const box = one.getByRole('textbox', { name: 'Your answer' })
    await expect(box).toHaveFocus()
    await userEvent.type(box, 'Use the Vietnamese one{Shift>}{Enter}{/Shift}for all of them')
    await expect(box).toHaveValue('Use the Vietnamese one\nfor all of them')
    await resizeOrder(canvasElement, box)
    await expect(box).toHaveFocus()
    standIn.reachable = false
    await userEvent.click(one.getByRole('button', { name: 'Send answer' }))
    await expect(await one.findByRole('alert')).toHaveTextContent('No answer from Legan. Your text is still here, and you can send it again.')
    await expect(box).toHaveValue('Use the Vietnamese one\nfor all of them')
    standIn.reachable = true
    await userEvent.type(box, '{Enter}')
    await waitFor(() => expect(one.getByText('Waiting for a computer')).toBeVisible())
    await waitFor(() => expect(one.getByText(/^Use the Vietnamese one\s+for all of them$/)).toBeVisible())
    await expect(one.queryByRole('textbox', { name: 'Your answer' })).toBeNull()
    await expect(attempts()).toHaveLength(1)
    await expect(getState().composerDrafts[`attempt:${ORDER}:1:answer`]).toBeUndefined()
  },
}
export const AnswerKeptForTheNextBuild: Story = {
  ...scene({ stage: 'needs_input', attempts: [attempt(1, 'waiting_input')], steps: { 'run-1': { end: asked } } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await userEvent.type(await one.findByRole('textbox', { name: 'Your answer' }), 'Skip them')
    await userEvent.click(one.getByRole('button', { name: 'Stop' }))
    const kept = within(await one.findByRole('group', { name: 'Your answer' }))
    await expect(kept.getByText('Skip them')).toBeVisible()
    await userEvent.click(kept.getByRole('button', { name: 'Discard answer' }))
    await waitFor(() => expect(one.queryByRole('group', { name: 'Your answer' })).toBeNull())
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await expect(await one.findByText('Skip them')).toBeVisible()
    const next = await side(canvasElement)
    const again = await next.findByRole('button', { name: 'Build again' })
    await waitFor(() => expect(again).toBeEnabled())
    await userEvent.click(again)
    await waitFor(() => expect(attempts()).toHaveLength(2))
    await expect(attempts()[1]!.answers).toEqual([{ attempt: 1, question: asked, answer: 'Skip them', withNextBuild: true }])
    await waitFor(() => expect(getState().composerDrafts[`attempt:${ORDER}:1:answer`]).toBeUndefined())
    saveDraft(`attempt:${ORDER}:1:answer`, 'Skip them')
    const stop = await next.findByRole('button', { name: 'Stop' })
    await new Promise(resolve => setTimeout(resolve, SAFE_AFTER_MS + 100))
    await userEvent.click(stop)
    const third = await next.findByRole('button', { name: 'Build again' })
    await waitFor(() => expect(third).toBeEnabled())
    await expect(within(canvasElement).queryByRole('group', { name: 'Your answer' })).toBeNull()
    await userEvent.click(third)
    await waitFor(() => expect(attempts()).toHaveLength(3))
    await expect(attempts()[2]!.answers).toBeUndefined()
  },
}

export const AnswerKept: Story = {
  ...scene({ stage: 'needs_input', attempts: [attempt(1, 'waiting_input')], steps: { 'run-1': { end: asked } } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await userEvent.type(await one.findByRole('textbox', { name: 'Your answer' }), 'Skip them')
    await userEvent.click(one.getByRole('button', { name: 'Stop' }))
    await expect(await one.findByRole('group', { name: 'Your answer' })).toBeVisible()
  },
}

export const QuestionOnAPhone: Story = phone('question')

export const BuildNotSent: Story = {
  ...scene({ stage: 'ready' }),
  name: 'Build while an edit can’t be saved: nothing is sent',
  play: async ({ canvasElement }) => {
    const build = await (await side(canvasElement)).findByRole('button', { name: 'Build' })
    await waitFor(() => expect(build).toBeEnabled())
    standIn.reachable = false
    editRecord('workOrders', ORDER, { outOfScope: 'Refunds.' })
    await userEvent.click(build)
    await waitFor(() => expect(screen.getByText('Not sent. Try again later.')).toBeVisible())
    await expect(attempts()).toHaveLength(0)
    standIn.reachable = true
    await waitFor(() => expect(build).toBeEnabled())
    await userEvent.click(build)
    await waitFor(() => expect(attempts()).toHaveLength(1))
  },
}

export const Finished: Story = {
  ...scene({ stage: 'review', attempts: [attempt(1, 'done', { summary })], steps: { 'run-1': { end: summary } } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Ready for review')).toBeVisible()
    await waitFor(() => expect(one.getByText(/Worked for 14/)).toBeVisible())
    await expect(one.getByText('3 files changed')).toBeVisible()
    await expect(one.getByText('Passed, 48 seconds')).toBeVisible()
    await userEvent.click(one.getByRole('button', { name: 'See what it was given' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'What attempt 1 was given' }))
    await waitFor(() => expect(dialog.getByText(/Write the reminder row/)).toBeVisible())
    await expect(dialog.queryByRole('textbox', { name: /criterion/i })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await expect(one.queryByText('Built from an earlier text.')).toBeNull()
    patch('workOrders', ORDER, { outOfScope: 'Refunds.' })
    await waitFor(() => expect(one.getByText('Built from an earlier text.')).toBeVisible())
  },
}
export const FinishedOnAPhone: Story = phone('finished')

export const GivenAfterAReview: Story = {
  ...scene({ stage: 'review', attempts: [attempt(2, 'done', { summary, answers: [{ attempt: 1, question: 'Which email template?', answer: 'Use the Vietnamese one' }], feedback: [{ attempt: 1, note: 'Send only one reminder.', unmet: [] }] })], steps: { 'run-2': { end: summary } } }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await card(canvasElement, 2)).getByRole('button', { name: 'See what it was given' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'What attempt 2 was given' }))
    const said = within(await dialog.findByRole('region', { name: 'What you said before' }))
    await waitFor(() => expect(said.getByText('Use the Vietnamese one')).toBeVisible())
    await expect(said.getByText('The agent asked in attempt 1: Which email template?')).toBeVisible()
    await expect(said.getByText('Send only one reminder.')).toBeVisible()
  },
}

const failed = (reason: string, error: string, more: Parameters<typeof attempt>[2] = {}) => scene({ stage: 'failed', attempts: [attempt(1, 'failed', { reason, error, ...more })], steps: { 'run-1': { end: error } } })

export const DefaultBranch: Story = scene(() => ({
  stage: 'failed',
  steps: { 'run-1': { said: 'Getting the repository ready.', steps: [], end: 'The remote origin has no default branch.' } },
  attempts: [attempt(1, 'failed', { reason: 'fetch_failed', error: 'The remote origin of github.com/kestrel/client-portal has no default branch now. Set one on its Git server, then build again.' })],
}))

const INSTALL_ENDED = 'The install command ended with code 1, so no agent started. The command: npm ci\n\nnpm error code EUSAGE\nnpm error package.json and package-lock.json are not in sync.'
export const FailedOnTheInstall: Story = {
  ...failed('install_failed', INSTALL_ENDED),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('No agent started. Fix the cause in the repository and push the change, or correct the install command on Studio Mac. Then build again.')).toBeVisible()
    await expect(within(one.getByRole('region', { name: 'Log of the install command' })).getByText('npm error code EUSAGE')).toBeVisible()
  },
}
export const FailedOnTheInstallOfEarlierCode: Story = {
  ...scene({ stage: 'failed', attempts: [first(), second('failed', { reason: 'install_failed', error: INSTALL_ENDED })], reviews: [review(1, 'changes_requested')], steps: { 'run-2': { end: INSTALL_ENDED } } }),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await expect(next.getByText('Build again keeps what attempt 1 changed. If the install command needs a newer file from the default branch, start fresh.')).toBeVisible()
    await expect(next.getByRole('button', { name: 'Build again' })).toBeVisible()
    const fresh = next.getByRole('button', { name: 'Start fresh' })
    await waitFor(() => expect(fresh).toBeEnabled())
    await userEvent.click(fresh)
    await card(canvasElement, 3)
    await waitFor(() => expect(getState().workAttempts?.find(({ n }) => n === 3)?.builtOn).toEqual({ attempt: 1, how: 'summary' }))
  },
}
export const FailedOnTheInstallOfEarlierCodeStill: Story = scene({ stage: 'failed', attempts: [first(), second('failed', { reason: 'install_failed', error: INSTALL_ENDED })], reviews: [review(1, 'changes_requested')], steps: { 'run-2': { end: INSTALL_ENDED } } })
export const FailedOnTheInstallOnAPhone: Story = phone('failed-on-the-install')

export const FailedOnTheAccount: Story = {
  ...failed('account_expired', 'Claude Code said the sign-in is over.', { target: THERE }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('The Claude Code sign-in on Workstation has expired')).toBeVisible()
    await expect(one.getByRole('button', { name: 'Copy ~/.legan/bin/legan account login claude' })).toBeVisible()
    await expect(one.queryByRole('button', { name: 'Try again' })).toBeNull()
  },
}
export const FailedAndStillBlocked: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'failed', { reason: 'account_expired', target: THERE })], accounts: { state: 'expired' } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getAllByRole('button', { name: 'Copy ~/.legan/bin/legan account login claude' })).toHaveLength(1))
    await expect((await card(canvasElement, 1)).getByText('The Claude Code sign-in on Workstation has expired')).toBeVisible()
    const again = (await side(canvasElement)).getByRole('button', { name: 'Build again' })
    await waitFor(() => expect(again).toHaveAttribute('aria-disabled', 'true'))
  },
}
export const FailedOnTheAccountOnAPhone: Story = phone('failed-on-the-account')

const outdated = () => attempt(1, 'failed', { reason: 'runner_outdated' })
export const FailedOnAnOlderLegan: Story = {
  ...scene({ stage: 'failed', attempts: [outdated()], computers: { notTaken: { version: '0.3.1', why: 'needs_command' }, updateCommand: '~/.legan/bin/legan update' } }),
  name: 'A build failed on an older Legan whose update needs a command',
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Studio Mac has an older Legan that can’t build yet')).toBeVisible()
    await expect(one.getByText('The computer’s page shows the command for the update.')).toBeVisible()
    await expect(one.getByRole('button', { name: 'Open computer' })).toBeVisible()
  },
}
export const FailedOnATeammatesOlderLegan: Story = {
  ...page('/work-order/WO-1', { setup: () => {
    show({ stage: 'failed', attempts: [outdated()] })
    update(s => ({ computers: s.computers!.filter(one => one.id !== 'studio') }))
  } }),
  name: 'A build failed on an older Legan on a teammate’s computer',
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Studio Mac has an older Legan that can’t build yet')).toBeVisible()
    await expect(one.getByText('It works there once Legan on that computer is updated.')).toBeVisible()
    await expect(one.queryByRole('button', { name: 'Open computer' })).toBeNull()
  },
}

export const FailedWithAnAccountNobodyCouldCheck: Story = {
  ...failed('account_unasked', 'Legan couldn’t check which account Claude Code on Workstation uses.', { target: THERE }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Legan couldn’t check which account Claude Code uses on Workstation')).toBeVisible()
    await expect(one.getByText('Build again. If it happens again, check that Claude Code starts on Workstation.')).toBeVisible()
    await waitFor(async () => expect((await side(canvasElement)).getByRole('button', { name: 'Build again' })).toBeEnabled())
  },
}
export const FailedWithAnAccountWithoutAName: Story = {
  ...failed('account_unnamed', 'Claude Code on Workstation didn’t say which account it uses.', { target: THERE }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Claude Code on Workstation didn’t say which account it uses')).toBeVisible()
    await expect(one.getByRole('button', { name: 'Copy ~/.legan/bin/legan account login claude' })).toBeVisible()
    await waitFor(async () => expect((await side(canvasElement)).getByRole('button', { name: 'Build again' })).toBeEnabled())
  },
}

export const FailedOnTheModel: Story = {
  ...failed('model', 'The program’s own sentence.', { target: { ...THERE, model: 'claude-sonnet-5-6-with-a-very-long-name-from-the-company-gateway' } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Claude Code can’t use the model “claude-sonnet-5-6-with-a-very-long-name-from-the-company-gateway”')).toBeVisible()
    await expect(one.getByText('Choose another model on the work order, then build again.')).toBeVisible()
  },
}
export const FailedWithNoOtherAccount: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'failed', { reason: 'plan_limit', error: null, target: { ...TARGET, model: 'opus' } })], steps: { 'run-1': { end: 'Claude usage limit reached.', run: { reason: 'plan_limit', requestedModel: 'opus', choice: { kind: 'build', source: 'a-studio', label: TARGET.accountLabel, reason: null, computer: null, noneWith: 'Opus' } } } } }),
  name: 'A build that stopped at its limit says that no other account has the chosen model',
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('No other account in your order has Opus. To go on now, choose another model, then build again.')).toBeVisible()
  },
}
export const FailedOnTheModelOnAPhone: Story = phone('failed-on-the-model')

export const FailedOnALongConversation: Story = {
  ...failed('conversation_too_long', 'The program’s own sentence.', { target: THERE }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('The build got too long for Claude Code')).toBeVisible()
    await expect(one.getByText('Split the work order into smaller ones, then build those.')).toBeVisible()
  },
}

export const FailedOnAnAddressThatDoesntAnswer: Story = {
  ...failed('source_unreachable', 'The program’s own sentence.', { target: { ...THERE, account: 'asrc_one', accountLabel: 'Team gateway' } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Workstation couldn’t reach “Team gateway”')).toBeVisible()
    await expect(one.getByText('Check that it’s on and that Workstation can connect to it, then build again.')).toBeVisible()
    await expect(one.getByRole('button', { name: 'Open computer' })).toBeVisible()
  },
}

export const FailedWithNoChanges: Story = {
  ...failed('no_changes', 'The agent finished without changing a file.'),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('The agent finished without changing a file')).toBeVisible()
    const again = (await side(canvasElement)).getByRole('button', { name: 'Build again' })
    await waitFor(() => expect(again).toBeEnabled())
    await userEvent.click(again)
    await card(canvasElement, 2)
    await expect(attempts().map(({ n, state }) => [n, state])).toEqual([[1, 'failed'], [2, 'queued']])
    const show1 = await within(canvasElement).findByRole('button', { name: 'Show attempt 1' })
    await userEvent.click(show1)
    await expect(within(canvasElement).getByRole('button', { name: 'Hide attempt 1' })).toHaveFocus()
    await expect((await card(canvasElement, 1)).getByText('Build failed')).toBeVisible()
  },
}

export const FailedForAnUnknownReason: Story = {
  ...failed('disk_full', 'There is no space left on Studio Mac.'),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('The build failed')).toBeVisible()
    await expect(one.getByText('There is no space left on Studio Mac.')).toBeVisible()
    const again = (await side(canvasElement)).getByRole('button', { name: 'Build again' })
    await waitFor(() => expect(again).toBeEnabled())
    await userEvent.click(again)
    await card(canvasElement, 2)
    const show1 = await within(canvasElement).findByRole('button', { name: 'Show attempt 1' })
    await expect(show1.closest('.fac-at-line')).toHaveTextContent('Attempt 1 Build failed. There is no space left on Studio Mac.')
    await userEvent.click(show1)
    await expect((await card(canvasElement, 1)).getByText('There is no space left on Studio Mac')).toBeVisible()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Hide attempt 1' }))
  },
}

export const Stopped: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'stopped', { reason: 'factory_access_lost', error: FACTORY_ACCESS_WORDS })] }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText(FACTORY_ACCESS_WORDS)).toBeVisible()
    await expect(one.queryByText('You stopped this build.')).toBeNull()
  },
}

export const StoppedByYou: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'stopped')] }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('You stopped this build.')).toBeVisible()
    await expect(within(canvasElement).queryByText('Build failed')).toBeNull()
  },
}

const LEFT = { commit: 'd41c7e2b90a', files: 2, until: new Date(nowMs() + 7 * 86_400_000).toISOString() }

export const StoppedWithUnfinishedCode: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'stopped', { unfinished: LEFT })] }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText(/^You stopped this build\. Its unfinished code is kept on Studio Mac until \w+ \d+\.$/)).toBeVisible()
    const next = await side(canvasElement)
    await expect(next.getByRole('button', { name: 'Start fresh' })).toBeVisible()
    await userEvent.click(next.getByRole('button', { name: 'Go on from the unfinished code' }))
    await card(canvasElement, 2)
    await waitFor(() => expect(getState().workAttempts?.find(({ n }) => n === 2)?.builtOn).toEqual({ attempt: 1, how: 'commit', unfinished: true }))
  },
}
export const StoppedWithUnfinishedCodeStill: Story = scene({ stage: 'failed', attempts: [attempt(1, 'stopped', { unfinished: LEFT })] })

const lostOnTheWay = (why: string) => scene({ stage: 'failed', attempts: [attempt(1, 'stopped', { target: THERE, unfinished: { why, there: true } })] })
export const StoppedFilesDidNotComeBack: Story = {
  ...lostOnTheWay('proxy_cut'),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('You stopped this build. The agent worked on Workstation, and its files couldn’t be brought back from there, so the next build can’t go on from them.')).toBeVisible()
    await expect(within(canvasElement).queryByRole('button', { name: 'Go on from the unfinished code' })).toBeNull()
  },
}
export const StoppedFilesHeldAKey: Story = lostOnTheWay('change_holds_key')

const ON_WORKSTATION = { ...THERE, machine: THERE.accountMachine, machineName: THERE.accountMachineName }
const NOT_HERE: Scene = {
  stage: 'failed',
  attempts: [
    attempt(1, 'stopped', { unfinished: LEFT, target: ON_WORKSTATION }),
    attempt(2, 'failed', { reason: 'unfinished_not_here', error: 'The unfinished code didn’t come, so this build didn’t start.', endedAt: at(3, 11), builtOn: { attempt: 1, how: 'summary', computer: 'Workstation', why: 'proxy_unreachable', unfinished: true } }),
  ],
  steps: { 'run-2': { said: 'Getting the repository ready.', steps: ['Getting the code of attempt 1'], end: 'The unfinished code didn’t come, so this build didn’t start.' } },
}

export const UnfinishedCodeDidNotCome: Story = {
  ...scene(NOT_HERE),
  play: async ({ canvasElement }) => {
    const two = await card(canvasElement, 2)
    await expect(two.getByText('The unfinished code of attempt 1 didn’t come')).toBeVisible()
    await expect(two.getByText(/^So this build didn’t start: Studio Mac couldn’t reach Workstation over Tailscale\. The code is still kept\. Fix that and go on from it, or start fresh\.$/)).toBeVisible()
    await expect(two.queryByText(/^Started without/)).toBeNull()
    await expect((await side(canvasElement)).getByRole('button', { name: 'Go on from the unfinished code' })).toBeVisible()
  },
}

export const UnfinishedCodeNotFound: Story = {
  ...scene({ ...NOT_HERE, attempts: NOT_HERE.attempts!.map(one => one.n === 2 ? { ...one, builtOn: { ...one.builtOn!, why: 'repo_missing' } } : one) }),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 2)).getByText(/^So this build didn’t start: Workstation couldn’t open the repository\. Check that .+ The code may still be there\. Go on from it to try again, or start fresh\.$/)).toBeVisible()
    await expect((await side(canvasElement)).getByRole('button', { name: 'Go on from the unfinished code' })).toBeVisible()
  },
}

export const AnsweredWithoutItsCode: Story = {
  ...scene({ stage: 'running', attempts: [attempt(1, 'running', { resumed: { why: 'commit_gone' } })], steps: { 'run-1': { steps: ['Read server/jobs/schedule.ts'] } } }),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 1)).getByText('After the answer, the build started again without the code from before, because Studio Mac no longer has it.')).toBeVisible()
  },
}

export const AnsweredAndWaitsForItsCode: Story = {
  ...scene({ stage: 'queued', attempts: [attempt(1, 'queued')], steps: { 'run-1': { claimed: null, run: { queuedReason: 'Studio Mac is saving the code from before your answer. Then the build goes on.' } } } }),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 1)).getByText('Studio Mac is saving the code from before your answer. Then the build goes on.')).toBeVisible()
  },
}

const WORKS = attempt(1, 'running', { target: ON_WORKSTATION })
const TO_STUDIO = { machine: 'studio', computer: 'Studio Mac', agent: 'claude' as const }
const moving = (state: 'stopping' | 'starting', more: Partial<NonNullable<typeof WORKS.moving>> = {}): Scene => ({ stage: 'running', attempts: [{ ...WORKS, state: 'stopping', moving: { ...TO_STUDIO, state, ...more } }] })

export const MoveABuild: Story = {
  ...scene({ stage: 'running', attempts: [WORKS] }),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await userEvent.click(next.getByRole('button', { name: 'Move to another computer' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Move to another computer' }))
    const move = await dialog.findByRole('button', { name: 'Move to Studio Mac' })
    await waitFor(() => expect(move).not.toHaveAttribute('aria-disabled'))
    await waitFor(() => expect(dialog.getByText('Legan stops this build on Workstation and saves what the agent has written. Then attempt 2 goes on from it on Studio Mac.')).toBeVisible())
    await resizeOrder(canvasElement, move)
    await userEvent.dblClick(move)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(attempts()).toHaveLength(1)
    await expect(next.getByText('Moving to Studio Mac. Workstation stops first.')).toBeVisible()
    await userEvent.click(next.getByRole('button', { name: 'Cancel the move' }))
    await waitFor(() => expect(attempts()[0]!.state).toBe('running'))
    await expect(await next.findByRole('button', { name: 'Move to another computer' })).toBeVisible()
  },
}

export const MoveAfterCancel: Story = {
  ...scene({ stage: 'running', attempts: [WORKS] }),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    const api = factoryApi()
    const { moveAttempt } = api
    const requests: string[] = []
    try {
      api.moveAttempt = async (id, input) => {
        requests.push(input.requestId!)
        const answer = await moveAttempt(id, input)
        if (requests.length === 1) throw new ApiError({ code: 'network', status: 0 })
        return answer
      }
      const press = async () => {
        await userEvent.click(await next.findByRole('button', { name: 'Move to another computer' }))
        const dialog = within(await screen.findByRole('dialog', { name: 'Move to another computer' }))
        const button = await dialog.findByRole('button', { name: 'Move to Studio Mac' })
        await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'))
        await userEvent.click(button)
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      }
      await press()
      await userEvent.click(await next.findByRole('button', { name: 'Cancel the move' }))
      await waitFor(() => expect(attempts()[0]!.state).toBe('running'))
      await press()
      await waitFor(() => expect(attempts()[0]!.moving?.state).toBe('stopping'))
      await expect(new Set(requests).size).toBe(2)
    } finally {
      api.moveAttempt = moveAttempt
    }
  },
}

export const MoveDialog: Story = {
  ...scene({ stage: 'running', attempts: [WORKS] }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Move to another computer' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Move to another computer' }))
    await waitFor(async () => expect(await dialog.findByRole('button', { name: 'Move to Studio Mac' })).not.toHaveAttribute('aria-disabled'))
  },
}

export const MoveWithFilesFromThere: Story = {
  ...scene({ stage: 'running', attempts: [attempt(1, 'running', { target: THERE })] }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Move to another computer' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Move to another computer' }))
    await waitFor(() => expect(dialog.getByText('Legan stops this build, brings what the agent has written back from Workstation to Studio Mac, and saves it. Then attempt 2 goes on from it on Workstation.')).toBeVisible())
    await waitFor(async () => expect(await dialog.findByRole('button', { name: 'Move to Workstation' })).not.toHaveAttribute('aria-disabled'))
    await expect(dialog.queryByText('What the agent has written can be lost')).toBeNull()
  },
}

export const MoveWithoutTheFiles: Story = {
  ...scene({ stage: 'running', attempts: [attempt(1, 'running', { target: THERE })], computers: { runnerVersion: '0.2.255' } }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Move to another computer' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Move to another computer' }))
    await waitFor(() => expect(dialog.getByText(/^It works on Workstation, and its files come back to Studio Mac only when it finishes, because Legan on one of the two computers is too old\./)).toBeVisible())
    await waitFor(async () => expect(await dialog.findByRole('button', { name: 'Move to Workstation without the files' })).not.toHaveAttribute('aria-disabled'))
  },
}

export const MoveAsWorkBegins: Story = {
  ...scene({ stage: 'queued', attempts: [attempt(1, 'queued', { target: THERE })], steps: { 'run-1': { claimed: null } } }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Move to another computer' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Move to another computer' }))
    const move = await dialog.findByRole('button', { name: 'Move to Workstation' })
    await waitFor(() => expect(move).not.toHaveAttribute('aria-disabled'))
    const api = factoryApi()
    const { moveAttempt } = api
    try {
      api.moveAttempt = async () => { throw new ApiError({ code: 'code_stays', status: 409, message: 'The agent has started work.' }) }
      await userEvent.click(move)
      await expect(await dialog.findByRole('button', { name: 'Move to Workstation without the files' })).toBeVisible()
      await waitFor(() => expect(dialog.getByText('What the agent has written can be lost')).toBeVisible())
      await expect(dialog.queryByText(/^Nothing has started/)).toBeNull()
    } finally {
      api.moveAttempt = moveAttempt
    }
  },
}

export const MoveABuildThatWaits: Story = {
  ...scene({ stage: 'queued', attempts: [attempt(1, 'queued', { target: ON_WORKSTATION })], steps: { 'run-1': { claimed: null } } }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Move to another computer' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Move to another computer' }))
    const move = await dialog.findByRole('button', { name: 'Move to Studio Mac' })
    await waitFor(() => expect(move).not.toHaveAttribute('aria-disabled'))
    await waitFor(() => expect(dialog.getByText('Nothing has started yet, so attempt 2 starts on Studio Mac at once.')).toBeVisible())
    await userEvent.click(move)
    await expect((await card(canvasElement, 2)).getByText('Moved here from Workstation.')).toBeVisible()
  },
}

export const MovingStops: Story = {
  ...scene(moving('stopping', { sent: true })),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await expect(next.getByText('Moving to Studio Mac. Workstation stops first.')).toBeVisible()
    await expect(next.queryByRole('button', { name: 'Cancel the move' })).toBeNull()
  },
}

export const MovingSaves: Story = {
  ...scene(moving('starting')),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await expect(next.getByText('Workstation is saving the unfinished code. Then attempt 2 starts on Studio Mac.')).toBeVisible()
    await expect(next.getByRole('button', { name: 'Stop' })).toBeEnabled()
    await userEvent.click(next.getByRole('button', { name: 'Start fresh on Studio Mac' }))
    await card(canvasElement, 2)
    await waitFor(() => expect(attempts().map(({ state, moving: to }) => [state, to?.state ?? null])).toEqual([['stopped', 'moved'], ['queued', null]]))
  },
}

export const MovingWaits: Story = {
  ...scene(moving('starting', { waits: { why: 'no_word', text: 'Workstation hasn’t handed over the unfinished code yet. Check that it’s on and connected.' } })),
  play: async ({ canvasElement }) => {
    await expect((await side(canvasElement)).getByText(/^Workstation hasn’t handed over .+ Attempt 2 starts on Studio Mac when the code can come\.$/)).toBeVisible()
    await expect((await card(canvasElement, 1)).getByText('Waiting to move to Studio Mac')).toBeVisible()
  },
}

export const MovingWayClosed: Story = scene(moving('starting', { waits: { why: 'out_of_reach', text: 'The unfinished code of attempt 1 can’t get to the computer you chose. The proxy is off on Workstation. To turn it on, run legan proxy on there.' } }))

export const MovingCodeNotKept: Story = scene({ ...moving('starting', { waits: { why: 'not_kept', text: 'Workstation couldn’t keep the unfinished code, so it can’t come along.' } }) })

export const MoveRefused: Story = {
  ...scene({ stage: 'failed', attempts: [{ ...WORKS, state: 'stopped', endedAt: at(2, 24), unfinished: LEFT, moving: { ...TO_STUDIO, state: 'refused', text: 'Studio Mac is offline. Wake it up, or choose another computer.' } }] }),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 1)).getByText('This didn’t move to Studio Mac, and the build has stopped')).toBeVisible()
    await expect((await side(canvasElement)).getByRole('button', { name: 'Go on from the unfinished code' })).toBeVisible()
  },
}

export const Moved: Story = {
  ...scene({ stage: 'running', attempts: [
    { ...WORKS, state: 'stopped', endedAt: at(2, 24), unfinished: LEFT, moving: { ...TO_STUDIO, state: 'moved', next: 'run-2' } },
    attempt(2, 'running', { builtOn: { attempt: 1, how: 'commit', unfinished: true } }),
  ], steps: { 'run-2': { run: { claimedAt: new Date(nowMs() - 373_000).toISOString() } } } }),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 2)).getByText('Moved here from Workstation, with the unfinished code of attempt 1.')).toBeVisible()
    await expect(within(canvasElement).getByText(/^Stopped\. This build moved to Studio Mac\./)).toBeVisible()
  },
}

export const MovedWithoutTheCode: Story = {
  ...scene({ ...NOT_HERE, attempts: NOT_HERE.attempts!.map(one => one.n === 1 ? { ...one, moving: { ...TO_STUDIO, state: 'moved', next: 'run-2' } } : one) }),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Show attempt 1' }))
    await expect((await card(canvasElement, 1)).getByText(/^The move to Studio Mac didn’t work, because the unfinished code didn’t arrive there\. To go on from it, select Go on from the unfinished code\./)).toBeVisible()
    await expect((await card(canvasElement, 2)).getByText('Moved here from Workstation.')).toBeVisible()
    await expect((await side(canvasElement)).getByRole('button', { name: 'Go on from the unfinished code' })).toBeVisible()
  },
}

export const MoveOnAPhone: Story = phone('move-dialog')

export const StoppedStartsFresh: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'stopped', { unfinished: { ...LEFT, left: 1 } })] }),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 1)).getByText(/One file whose name can hold a secret was left out\.$/)).toBeVisible()
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: 'Start fresh' }))
    await card(canvasElement, 2)
    await waitFor(() => expect(getState().workAttempts?.find(({ n }) => n === 2)?.builtOn).toBeNull())
  },
}

export const StoppedWithAKey: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'stopped', { unfinished: { why: 'change_holds_key' } })] }),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 1)).getByText(/A change holds a key that is saved on Studio Mac/)).toBeVisible()
    const next = await side(canvasElement)
    await expect(next.getByRole('button', { name: 'Build again' })).toBeVisible()
    await expect(next.queryByRole('button', { name: 'Go on from the unfinished code' })).toBeNull()
  },
}

export const Lost: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'lost')], steps: { 'run-1': { end: 'Legan kept everything it had sent.' } } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getByText('Lost contact with Studio Mac')).toBeVisible()
    patch('agentRuns', 'run-1', { state: 'running', lostAt: null })
    patch('agentSessions', `wo-${ORDER}`, session => ({ activities: session.activities.filter(one => one.type !== 'error'), runs: session.runs.map(run => ({ ...run, state: 'running' })) }))
    patch('workAttempts', `${ORDER}:1`, { state: 'running' })
    patch('workOrders', ORDER, { stage: 'running' })
    await waitFor(() => expect(one.getByText('Building')).toBeVisible())
    await expect(one.queryByText('Lost contact with Studio Mac')).toBeNull()
    await expect((await side(canvasElement)).getByRole('button', { name: 'Stop' })).toBeVisible()
  },
}

export const LostSaysWhy: Story = {
  ...scene({ stage: 'failed', attempts: [attempt(1, 'lost')], steps: { 'run-1': { run: { choice: { kind: 'build', source: 'claude/mark/one', label: 't•••@k•••.com', reason: 'picked', computer: 'picked' } } } } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(await one.findByText('Claude Code, t•••@k•••.com on Studio Mac. You chose Claude Code and the computer.')).toBeVisible()
  },
}

const THROUGH_HUB = { ...attempt(1, 'failed').target, account: 'claude/hub/desk', accountLabel: 'the hub on Workstation' }

const HUB: Hub = { id: 'desk', machine: 'desk', on: false, address: '100.64.0.9:47820', version: null, accounts: [], callers: [{ join: 'join-studio', machine: 'studio', name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }] }

export const HubEnded: Story = {
  ...scene({ stage: 'failed', hubs: [HUB], attempts: [attempt(1, 'failed', { target: THROUGH_HUB, reason: 'hub_off', error: 'The hub on Workstation can’t be reached.' })], steps: { 'run-1': { run: { choice: { kind: 'build', source: 'claude/hub/desk', label: 'the hub on Workstation', reason: 'your_setting', computer: 'has_repository' } } } } }),
  name: 'A build that lost its hub says what to do',
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(await one.findByText('Lost contact with the hub on Workstation')).toBeVisible()
    await expect(one.getByText('Check that its computer is awake and the hub is on, then build again. Anything it had written is kept on Studio Mac.')).toBeVisible()
    await expect(await one.findByText(/^Claude Code, through the hub on Workstation, on Studio Mac\./)).toBeVisible()
    const next = await side(canvasElement)
    await expect(await next.findByText('The hub on Workstation doesn’t answer.')).toBeVisible()
  },
}

export const ChangesRequested: Story = {
  ...scene({ stage: 'changes_requested', attempts: [first()], reviews: [review(1, 'changes_requested')] }),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await waitFor(() => expect(next.getByRole('button', { name: 'Build attempt 2' })).toBeVisible())
    await expect(within(canvasElement).getByText('The agent gets your note and the criterion you marked not met.')).toBeVisible()
    const one = await card(canvasElement, 1)
    await userEvent.click(one.getByRole('button', { name: 'Show log of Lint' }))
    await waitFor(() => expect(one.getByText(/is never used/)).toBeVisible())
  },
}

export const ChangesRequestedWithAnAccountElsewhere: Story = {
  ...scene({ stage: 'changes_requested', attempts: [{ ...first(), target: THERE }], reviews: [review(1, 'changes_requested')] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getByText(/files go from Studio Mac to Workstation/)).toBeVisible())
    await expect(canvas.getByText('The agent gets your note and the criterion you marked not met.')).toBeVisible()
  },
}

export const SeveralAttempts: Story = {
  ...scene({ stage: 'review', attempts: [first(), second('lost', { reason: 'machine_offline' }), attempt(3, 'done', { feedback, builtOn: { attempt: 1, how: 'commit' }, summary })], reviews: [review(1, 'changes_requested')], steps: { 'run-3': { end: summary } } }),
  play: async ({ canvasElement }) => {
    const three = await card(canvasElement, 3)
    await expect(three.getByText('You asked after attempt 1')).toBeVisible()
    await expect(three.getByText('Built on what attempt 1 changed.')).toBeVisible()
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/3 files changed, Lint failed\./)).toBeVisible()
    const button = canvas.getByRole('button', { name: 'Show attempt 1' })
    button.focus()
    await userEvent.keyboard('{Enter}')
    await expect(canvas.getByRole('button', { name: 'Hide attempt 1' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(canvas.getByRole('button', { name: 'Show attempt 1' })).toHaveFocus()
  },
}
export const SeveralAttemptsOnAPhone: Story = phone('several-attempts')

export const OpenedFromALink: Story = {
  ...scene({ stage: 'review', attempts: [first(), second('done')], reviews: [review(1, 'changes_requested')] }, '/work-order/WO-1?attempt=1'),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 1)).getByText('Changes requested')).toBeVisible()
  },
}

export const ChecksNotRun: Story = {
  ...scene({
    stage: 'review', attempts: [attempt(1, 'done', { evidence: evidence({ checks: ['Types', 'Tests'].map(name => check(name, 'not_run', { reason: 'Studio Mac can’t start its sandbox, so nothing the agent wrote was run.' })) }) })],
  }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 1)
    await expect(one.getAllByText('Not run')).toHaveLength(2)
    await expect(one.getAllByText(/can’t start its sandbox/)).toHaveLength(2)
    await expect(one.queryByText(/Passed/)).toBeNull()
  },
}

export const NoChecks: Story = {
  ...scene({ stage: 'review', attempts: [attempt(1, 'done', { evidence: evidence({ checks: [] }) })] }),
  play: async ({ canvasElement }) => {
    await expect((await card(canvasElement, 1)).getByText('No check ran in this build.')).toBeVisible()
  },
}

export const UnchangedAfterAFailedDelivery: Story = {
  ...scene({ stage: 'review', attempts: [attempt(1, 'done', { review: 'rvw-1' }), attempt(2, 'done', { builtOn: { attempt: 1, how: 'commit' }, evidence: evidence({ files: [], unchanged: true }) })], reviews: [review(1, 'accepted', { note: '' })] }),
  play: async ({ canvasElement }) => {
    const two = await card(canvasElement, 2)
    await expect(two.getByText('The agent found nothing more to change, so this is the same as attempt 1.')).toBeVisible()
    await expect(two.getByText('Ready for review')).toBeVisible()
  },
}

const LONG = 'Máy trạm phòng kế toán của Nguyễn Thị Hồng Hạnh tại Thành phố Hồ Chí Minh'
const UNBROKEN = 'server/khach_hang_doanh_nghiep_va_ca_nhan_thong_bao_nhac_thanh_toan_truoc_ngay_den_han_ba_ngay_kiem_thu_tich_hop.test.ts'
const TITLE = 'Gửi một email nhắc thanh toán cho từng khách hàng trước ngày đến hạn ba ngày, kể cả khách hàng có nhiều hóa đơn trong cùng một tuần'
const STATUSES = ['passed', 'failed', 'timed_out', 'not_run'] as const
const long = { ...THERE, machineName: LONG, accountMachineName: 'may-tram-ke-toan-truong-chi-nhanh-thanh-pho-ho-chi-minh-so-hai' }

export const WorstCase: Story = {
  ...scene({
    stage: 'review', reviews: [review(1, 'changes_requested')],
    attempts: [
      attempt(1, 'done', { review: 'rvw-1', target: long, title: TITLE }),
      attempt(2, 'done', {
        target: long, title: TITLE, builtOn: { attempt: 1, how: 'summary', computer: long.machineName, why: 'proxy_unreachable' }, feedback: [{ attempt: 1, note: `Hóa đơn đã trả sáng nay vẫn nhận email.\n\nXem lại ${UNBROKEN} và thêm kiểm thử cho hóa đơn đã trả và hóa đơn đã hủy.`, unmet: [TITLE, UNBROKEN] }],
        evidence: evidence({
          files: Array.from({ length: 130 }, (_, i) => ({ path: `${i}/${UNBROKEN}`, change: 'modified' as const, added: 97, removed: 41 })),
          checks: Array.from({ length: 10 }, (_, i) => check(i % 3 ? `Kiểm thử tích hợp cho dịch vụ nhắc thanh toán ${i}` : `${UNBROKEN}-${i}`, STATUSES[i % 4]!, { log: `${UNBROKEN} `.repeat(30), ...(i % 4 === 3 && { reason: `${LONG} không khởi động được môi trường cách ly.` }) })),
        }),
      }),
    ],
    steps: { 'run-2': { steps: [`Wrote ${UNBROKEN}`], end: `${TITLE}\n\n\`${UNBROKEN}\`` } },
  }),
  play: async ({ canvasElement }) => {
    const two = await card(canvasElement, 2)
    await expect(two.getByText('130 files changed')).toBeVisible()
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth)
  },
}
export const WorstCaseOnAPhone: Story = phone('worst-case')

export const MissingFollowUp: Story = {
  ...scene({ stage: 'review', attempts: [first(), second('done', { summary, onto: { number: 128, head: 'a'.repeat(40) }, builtOn: { attempt: 1, how: 'summary', computer: 'Workstation', why: 'proxy_off' } })], reviews: [review(1, 'changes_requested')], steps: { 'run-2': { end: summary } } }),
  play: async ({ canvasElement }) => {
    const two = await card(canvasElement, 2)
    const line = two.getByText(/This build doesn’t include the changes from attempt 1/)
    await expect(line).toBeVisible()
    await expect(two.queryByText(/default branch/)).toBeNull()
    line.scrollIntoView({ block: 'center' })
  },
}

const stoppedFollowUp = (head: string, status: 'online' | 'offline' = 'online') => page('/work-order/WO-1', { setup: () => {
  const landed = { ...first(), evidence: evidence({ head: 'a'.repeat(40) }) }
  show({ stage: 'failed', attempts: [landed, second('stopped', { onto: { number: 128, head: 'a'.repeat(40) }, builtOn: null, unfinished: LEFT })], reviews: [review(1, 'changes_requested')], order: { latestDelivery: 'dlv-1' }, computers: { status } })
  update({ workDeliveries: [{
    id: 'dlv-1', order: ORDER, attempt: landed.id, n: 1, run: 'run-d', state: 'delivered', repository: landed.repository, branch: 'legan/wo-1-attempt-1', head: 'a'.repeat(40), error: null, reason: null, startedAt: at(1), endedAt: at(1),
    pullRequest: { url: `https://${landed.repository}/pull/128`, number: 128, title: 'WO-1', branch: 'legan/wo-1-attempt-1', head, state: 'open', seenAt: at(2) },
  }] })
} })

export const StoppedFollowUp: Story = {
  ...stoppedFollowUp('a'.repeat(40)),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await expect(next.getByText('Go on keeps what attempt 2 had written. Start fresh leaves it out.')).toBeVisible()
    await expect(next.getByRole('button', { name: 'Start fresh' })).toBeVisible()
    const on = next.getByRole('button', { name: 'Go on from the unfinished code' })
    await waitFor(() => expect(on).toBeEnabled())
    await userEvent.click(on)
    await card(canvasElement, 3)
    await waitFor(() => expect(attempts().find(({ n }) => n === 3)?.builtOn).toEqual({ attempt: 2, how: 'commit', unfinished: true }))
  },
}
export const StoppedFollowUpStill: Story = stoppedFollowUp('a'.repeat(40))

export const StoppedFollowUpMoved: Story = {
  ...stoppedFollowUp('b'.repeat(40)),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await expect(next.getByText(/^The pull request changed after attempt 2 started, so the next build can’t go on from/)).toBeVisible()
    await expect(next.getByRole('button', { name: 'Build again' })).toBeVisible()
    await expect(next.queryByRole('button', { name: 'Go on from the unfinished code' })).toBeNull()
  },
}

export const StoppedFollowUpMovesWhileWaiting: Story = {
  ...stoppedFollowUp('a'.repeat(40), 'offline'),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/Studio Mac has been offline since/)).toBeVisible()
    const arrive = slowAnswers()
    studioIs('online')
    await later()
    const on = (await side(canvasElement)).getByRole('button', { name: 'Go on from the unfinished code' })
    await userEvent.click(on)
    await waitFor(() => expect(on, 'the press is waiting').toHaveAttribute('aria-busy', 'true'))
    update(s => ({ workDeliveries: s.workDeliveries?.map(one => ({ ...one, pullRequest: one.pullRequest && { ...one.pullRequest, head: 'b'.repeat(40) } })) }))
    await later()
    arrive()
    await waitFor(() => expect(screen.getByText('The pull request changed since this unfinished build. Start fresh to keep the current files.')).toBeVisible())
    await expect(attempts(), 'nothing starts without the files').toHaveLength(2)
  },
}

const resolving = { number: 128, head: 'a'.repeat(40), resolve: true as const }

export const ResolvingConflicts: Story = {
  ...scene({ stage: 'running', attempts: [first(), second('running', { onto: resolving, builtOn: null, feedback: [] })], reviews: [review(1, 'accepted')] }),
  play: async ({ canvasElement }) => {
    const next = await side(canvasElement)
    await waitFor(() => expect(next.getByText('Resolving conflicts on pull request #128.')).toBeVisible())
  },
}

export const NoConflicts: Story = {
  ...page('/work-order/WO-1', { setup: () => {
    const landed = first()
    const stopped = second('failed', { reason: 'no_conflicts', error: 'The pull request no longer conflicts.', onto: resolving, feedback: [], builtOn: null })
    show({ stage: 'delivered', attempts: [landed, stopped], reviews: [review(1, 'accepted')], order: { latestDelivery: 'dlv-1', acceptedAttempt: landed.id } })
    update({ workDeliveries: [{
      id: 'dlv-1', order: ORDER, attempt: landed.id, n: 1, run: 'run-d', state: 'delivered', repository: landed.repository, branch: 'legan/wo-1-attempt-1', head: resolving.head, error: null, reason: null, startedAt: at(1), endedAt: at(1),
      pullRequest: { url: `https://${landed.repository}/pull/128`, number: 128, title: 'WO-1', branch: 'legan/wo-1-attempt-1', head: resolving.head, state: 'open', seenAt: at(2), merge: 'clean' },
    }] })
  } }),
  play: async ({ canvasElement }) => {
    const one = await card(canvasElement, 2)
    await waitFor(() => expect(one.getByText('The pull request no longer conflicts')).toBeVisible())
  },
}
