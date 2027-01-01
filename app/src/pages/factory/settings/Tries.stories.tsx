import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, CheckTry, Computer, MachineRepository, WorkCheck } from '../../../../../shared/index.ts'
import { getState, insert, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from '../api.ts'
import { demoOrders } from '../demoOrders.ts'
import { nowMs } from '../kit/clock.ts'
import { storedTexts } from '../review/standIn.ts'

export default { title: 'Pages/Factory try the checks', id: 'pages-factory-try', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

type Story = StoryObj

const PORTAL = 'github.com/kestrel/client-portal'
const BOOK = 'github.com/kestrel/handbook'
const ago = (minutes: number) => new Date(nowMs() - minutes * 60_000).toISOString()
const CHECKS = [{ name: 'Types', command: 'npm run types' }, { name: 'Tests', command: 'npm test' }, { name: 'Lint', command: 'npm run lint' }]
const repo = (key: string, more: Partial<MachineRepository> = {}): MachineRepository => ({ key, name: key.split('/').at(-1)!, defaultBranch: 'main', host: 'github', checks: CHECKS, ...more })
const studio = (more: Partial<Computer> = {}): Computer => ({
  id: 'studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: ago(1), pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }], repos: [repo(PORTAL), repo(BOOK, { checks: [] })], ...more,
})
const account: AgentAccount = { id: 'acc', machine: 'studio', agent: 'claude', method: 'subscription', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: ago(9000), checkedAt: null, expiresAt: null }

const passed = ({ name, command }: { name: string; command: string }, i = 0): WorkCheck => ({ name, command, status: 'passed', exitCode: 0, durationMs: 9_000 + i * 21_000, log: 'text-pass' })
const tried = (more: Partial<CheckTry> = {}): CheckTry => ({ id: 't1', machine: 'studio', repository: PORTAL, run: 'run-1', state: 'done', reason: null, error: null, commit: 'c70d2e94b1f', at: ago(12), install: { name: 'Install', command: 'npm ci', status: 'passed', exitCode: 0, durationMs: 24_000, log: 'text-pass' }, checks: CHECKS.map(passed), ...more })
const LINT: WorkCheck = { name: 'Lint', command: 'npm run lint', status: 'failed', exitCode: 1, durationMs: 4_100, log: 'text-lint' }
const NOT_RUN: WorkCheck = { name: 'End to end', command: 'npm run e2e', status: 'not_run', exitCode: null, durationMs: null, log: null, reason: 'A command this check needs was not found where a build can look.' }

const fill = (computers: Computer[], tries: CheckTry[]) => () => {
  update({ computers, agentAccounts: [account], checkTries: tries })
  storedTexts.put('text-pass', '$ npm test\n\n42 passing\n')
  storedTexts.put('text-lint', '$ npm run lint\nserver/schedule.ts:12:3  error  Unexpected await inside a loop  no-await-in-loop\n\n1 problem (1 error, 0 warnings)\n')
}
const settings = (computers: Computer[], tries: CheckTry[]): Story => page('/factory/invoices/settings', { setup: fill(computers, tries) })
const order = (computers: Computer[], tries: CheckTry[], more = {}): Story => page('/work-order/WO-1', { setup: () => {
  const { workOrders, ...rest } = demoOrders()
  const first = workOrders.find(one => one.pins) ?? workOrders[0]!
  update({ ...rest, workOrders: workOrders.map(one => one.id === first.id ? { ...one, ready: true, repository: PORTAL, stage: 'ready' as const, attempts: 0, latestAttempt: null, target: { machine: 'studio', account: 'acc', model: null }, ...more } : one), workAttempts: [] })
  fill(computers, tries)()
  return `/work-order/${first.key}`
} })

export const Never = settings([studio()], [])
export const Running = settings([studio()], [tried({ state: 'running', commit: null, at: ago(0) })])
export const Passed = settings([studio()], [tried()])
export const Failed = settings([studio()], [tried({ checks: [...CHECKS.slice(0, 2).map(passed), LINT] })])
export const NotRun = settings([studio()], [tried({ checks: [...CHECKS.map(passed), NOT_RUN] })])
export const FetchFailed = settings([studio()], [tried({ state: 'failed', reason: 'fetch_failed', error: `This computer couldn’t get the latest main branch of ${PORTAL}. Its remote can’t be reached, or Git here isn’t signed in to an account that can read it. Check that git fetch works in its folder, then try again.`, commit: null, install: null, checks: [] })])
const installEnded = (exitCode: number, command = 'npm ci') => settings([studio()], [tried({ install: { name: 'Install', command, status: 'failed', exitCode, durationMs: 3_000, log: 'text-lint' }, checks: CHECKS.map(one => ({ ...passed(one), status: 'not_run' as const, exitCode: null, durationMs: null, log: null, reason: 'The install failed.' })) })])
export const InstallFailed: Story = {
  ...installEnded(1),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Fix the cause in the repository and push the change, or correct the install command on Studio Mac. Then try again.')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /--install/ })).toBeNull()
  },
}
export const InstallNotFound: Story = {
  ...installEnded(127, 'pnpm install'),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Copy ~/.legan/bin/legan repo add . --install "npm ci"' })).toBeVisible()
  },
}
export const Branches: Story = {
  ...settings([studio(), studio({ id: 'box', name: 'Build box' })], [tried({ branch: 'release/2.4' }), tried({ id: 't2', machine: 'box', run: 'run-2' })]),
  play: async ({ canvasElement }) => {
    const row = async (name: string) => (await within(canvasElement).findByText(`${name}: all 3 checks passed`)).closest('.ft-try')
    await expect(await row('Studio Mac')).toHaveTextContent('c70d2e9 on release/2.4,')
    await expect(await row('Build box')).toHaveTextContent('c70d2e9 on main,')
  },
}
export const NoSandbox = settings([studio({ commands: false })], [])
export const Paused = settings([studio({ pausedAt: ago(30) })], [tried({ at: ago(3000) })])
export const NoInstall = settings([studio({ repos: [repo(PORTAL, { checks: [...CHECKS, { name: 'End to end', command: 'npm run e2e', online: true }] })] })], [])
const LONG = 'github.com/kestrel-financial-services-holdings/cong-thong-tin-khach-hang-doanh-nghiep-dong-nam-a'
export const Long = settings([studio({ name: 'Máy tính của phòng kế toán tầng mười hai', repos: [repo(LONG, { checks: [{ name: 'kiem_tra_toan_ven_du_lieu_hoa_don_va_nhac_thanh_toan', command: 'npm run x' }, ...CHECKS] })] }), studio({ id: 'box', name: 'Build box', repos: [repo(LONG), repo(PORTAL)] })], [
  tried({ repository: LONG, branch: `release/${'phien-ban-cho-khach-hang-doanh-nghiep-'.repeat(4)}`, checks: [{ ...LINT, name: 'kiem_tra_toan_ven_du_lieu_hoa_don_va_nhac_thanh_toan', command: `npm run ${'very-long-check-name-'.repeat(6)}` }, NOT_RUN, ...CHECKS.map(passed)] }), tried({ id: 't2', machine: 'box', run: 'run-2' }),
])

export const OrderNever = order([studio()], [])
export const OrderRunning = order([studio()], [tried({ state: 'running', commit: null, at: ago(0) })])
export const OrderPassed = order([studio()], [tried()])
export const OrderFailed = order([studio()], [tried({ checks: [...CHECKS.slice(0, 2).map(passed), LINT] })])
export const OrderNoSandbox = order([studio({ commands: false })], [])
export const Offline = settings([studio({ status: 'offline' })], [tried({ at: ago(3000) })])
export const Restarted = settings([studio()], [tried({ state: 'failed', reason: 'runner_restarted', error: '“Studio Mac” restarted while Legan was working, so this did not finish.', commit: null, install: null, checks: [] })])

const started = (run: Partial<AgentRun>): Story => page('/factory/invoices/settings', { setup: () => {
  fill([studio()], [tried({ state: 'running', commit: null, install: null, checks: [], at: ago(0) })])()
  insert('agentRuns', { id: 'run-1', ...run } as AgentRun)
} })
const QUEUED: Partial<AgentRun> = { state: 'queued', queuedReason: 'Waiting for “Studio Mac”. 1 job is ahead.' }

const stops: NonNullable<Story['play']> = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const again = await canvas.findByRole('button', { name: 'Try again' })
  await expect(again).toHaveAttribute('aria-disabled', 'true')
  const stop = canvas.getByRole('button', { name: 'Stop' })
  standIn.waitMs = 300
  try {
    stop.focus()
    await userEvent.keyboard('{Enter}')
    await expect(await canvas.findByRole('button', { name: 'Stopping' })).toHaveFocus()
    await canvas.findByText('Studio Mac: the checks were stopped')
    await expect(canvas.queryByRole('button', { name: /^Stop/ })).toBeNull()
    await waitFor(() => expect(again).toHaveFocus())
    await expect(again).not.toHaveAttribute('aria-disabled', 'true')
  } finally {
    standIn.waitMs = 0
  }
}

export const StopRunning: Story = { ...started({ state: 'running', queuedReason: null }), play: stops }
export const StopWaiting: Story = { ...started(QUEUED), play: stops }

export const InLine: Story = {
  ...started(QUEUED),
  play: async ({ canvasElement }) => {
    const says = await within(canvasElement).findByText('Studio Mac: waiting to start')
    await expect(says).toBeVisible()
    await expect(within(canvasElement).getByText('Waiting for “Studio Mac”. 1 job is ahead.')).toBeVisible()
  },
}

export const Unfolded: Story = {
  ...page('/factory/invoices/settings', { setup: fill([studio()], [tried()]) }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const fold = await canvas.findByRole('button', { name: /^Types, Tests, Lint passed/ })
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await expect(canvas.queryByText('npm test')).toBeNull()
    await userEvent.click(fold)
    await waitFor(() => expect(canvas.getByText('npm test')).toBeVisible())
    await userEvent.click(fold)
    await waitFor(() => expect(canvas.getByText('npm test')).not.toBeVisible())
    await userEvent.click(fold)
    await waitFor(() => expect(canvas.getByText('npm test')).toBeVisible())
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
  },
}

export const PressTwice: Story = {
  ...page('/factory/invoices/settings', { setup: fill([studio()], []) }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const run = () => getState().checkTries?.[0]?.run
    const button = await canvas.findByRole('button', { name: 'Try the checks' })
    standIn.waitMs = 300
    try {
      await userEvent.click(button)
      await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'))
      await expect(button).toHaveFocus()
      await canvas.findByText('Studio Mac: running the checks')
    } finally {
      standIn.waitMs = 0
    }
    await expect(button).toHaveFocus()
    await expect(button).toHaveAttribute('aria-disabled', 'true')
    const first = run()
    await userEvent.click(button)
    await expect(run()).toBe(first)
    await canvas.findByText('Studio Mac: all 3 checks passed', undefined, { timeout: 8000 })
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(run()).not.toBe(first))
  },
}
