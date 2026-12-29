import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { CheckPress, Computer, WorkAttempt, WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { factoryApi, standIn } from '../api.ts'
import { refusal } from '../demoStore.ts'
import { attempt, evidence, PASSED, showReview } from './fixtures.ts'

export default { title: 'Pages/Factory online checks', id: 'pages-factory-online', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

type Story = StoryObj

const [LINT, ...REST] = PASSED as [WorkCheck, ...WorkCheck[]]
const WAITS: WorkCheck[] = [
  { name: 'Payment sandbox', command: 'npm run test:payments', status: 'not_run', exitCode: null, durationMs: null, log: null, reason: 'It needs the internet, and this build changed the code.', online: true, waits: true },
  { name: 'Bundle size', command: 'npm run size', status: 'not_run', exitCode: null, durationMs: null, log: null, reason: 'It waits for the check before it.', waits: true },
]
const RAN: WorkCheck[] = [
  { name: 'Payment sandbox', command: 'npm run test:payments', status: 'failed', exitCode: 1, durationMs: 14_000, log: null, online: true },
  { name: 'Bundle size', command: 'npm run size', status: 'passed', exitCode: 0, durationMs: 3_000, log: null },
]
const TOUCHED: NonNullable<WorkEvidence['touched']> = [{ path: 'package.json', how: 'decides' }, { path: 'server/jobs/invoiceReminders.test.ts', how: 'added' }]
const PRESSED: CheckPress = { run: 'run-press', at: '2026-07-24T05:10:00Z', state: 'running', install: false, reason: null, error: null }

type Shown = { evidence?: Partial<WorkEvidence>; attempt?: Partial<WorkAttempt>; computer?: Partial<Computer> | null; install?: string }

function show({ evidence: found = {}, attempt: more = {}, computer = {}, install }: Shown = {}): string {
  const path = showReview({ attempts: [attempt(1, { evidence: evidence({ checks: [LINT, ...REST, ...WAITS], touched: TOUCHED, ...found }), ...more })] })
  const { repository } = attempt(1)
  update({ computers: computer ? [{ id: 'm1', name: 'Studio Mac', os: 'macOS 15.5', status: 'online', lastSeenAt: null, runnerVersion: '0.3.0', updateAvailable: false, agents: [], proxy: null, commands: true, repos: [{ key: repository, name: 'portal', defaultBranch: 'main', host: 'github', checks: [], ...(install && { install }) }], ...computer }] : [] })
  return path
}

const story = (setup: () => string) => page('/work-order/WO-7/review', { setup, beforeEach: () => void Object.assign(standIn, { reachable: true, waitMs: 0 }) })
const block = async (root: HTMLElement) => within(await within(root).findByRole('region', { name: 'Checks with the internet' }))
const decisionOf = (root: HTMLElement) => within(within(root).getByRole('region', { name: 'Decision' }))

export const Waiting: Story = {
  ...story(() => show()),
  name: 'Online checks wait for a press',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByText('This command runs with the internet, on the files this build changed, on Studio Mac:')).toBeVisible()
    await expect(found.getByText('npm run test:payments')).toBeVisible()
    await expect(found.getByRole('button', { name: 'package.json' })).toBeVisible()
    await expect(found.getByText('Legan can’t know every file that decides what runs. Read the changes before you start it.')).toBeVisible()
    await userEvent.click(found.getByRole('button', { name: 'Run the online checks' }))
    await expect(await found.findByText('Running on Studio Mac')).toBeVisible()
    await expect(decisionOf(canvasElement).getByRole('button', { name: 'Checks: 2 not run' })).toBeVisible()
  },
}

export const Running: Story = {
  ...story(() => show({ attempt: { press: PRESSED } })),
  name: 'Online checks run, and can be stopped',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByRole('button', { name: 'Run the online checks' })).toHaveAttribute('aria-disabled', 'true')
    await expect(decisionOf(canvasElement).getByRole('button', { name: 'Checks: 2 not run' })).toBeVisible()
    await expect(found.getByRole('button', { name: 'Stop' })).toBeVisible()
  },
}

export const Done: Story = {
  ...story(() => show({ evidence: { checks: [LINT, ...REST, ...RAN], again: { at: PRESSED.at, install: null } }, attempt: { press: { ...PRESSED, state: 'done' } } })),
  name: 'The results of the online checks, with their time',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByText(/^The results are from /)).toBeVisible()
    await expect(found.getByRole('button', { name: 'Run them again' })).toBeVisible()
    await expect(decisionOf(canvasElement).getByRole('button', { name: 'Checks: 1 failed' })).toBeVisible()
  },
}

export const Failed: Story = {
  ...story(() => show({ attempt: { press: { ...PRESSED, state: 'failed', reason: 'machine_offline', error: 'Legan lost contact with the computer while it ran the checks. Try again.' } } })),
  name: 'The online checks didn’t finish',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByText('The checks didn’t finish')).toBeVisible()
    await expect(found.getByRole('button', { name: 'Run the online checks' })).not.toHaveAttribute('aria-disabled', 'true')
  },
}

export const Paused: Story = {
  ...story(() => show({ computer: { pausedAt: '2026-07-24T05:00:00Z' } })),
  name: 'The online checks can’t run on a paused computer',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByRole('button', { name: 'Run the online checks' })).toHaveAttribute('aria-disabled', 'true')
    await expect(found.getByText('Studio Mac is paused.')).toBeVisible()
  },
}

export const Removed: Story = {
  ...story(() => show({ computer: null })),
  name: 'Online checks can be tried again after Legan reports a removed computer',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    const button = await found.findByRole('button', { name: 'Run the online checks' })
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled', 'true'))
    const calls = factoryApi()
    const before = calls.checkAttempt
    const message = 'The computer this build ran on was removed from Legan. Build again on another computer, or try again once that computer is connected to your account.'
    calls.checkAttempt = async () => { throw refusal(409, 'machine_revoked', message) }
    try {
      await userEvent.click(button)
      await expect(await found.findByText(message)).toBeVisible()
      await expect(button).not.toHaveAttribute('aria-disabled', 'true')
    } finally {
      calls.checkAttempt = before
    }
  },
}

const CUT = 'A list in this result was too long for Legan, so more changed files may decide what runs.'

export const Cut: Story = {
  ...story(() => show({ evidence: { patchTruncated: true, patchWhole: true, left: { files: 4_000, touched: 900 } } })),
  name: 'Online checks, when the list of changed files was too long',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByText('This changed file decides what runs:')).toBeVisible()
    await expect(found.getByText(CUT)).toBeVisible()
  },
}

export const CutToNothing: Story = {
  ...story(() => show({ evidence: { patchTruncated: true, patchWhole: true, left: { files: 4_000, touched: 900 }, touched: [] } })),
  name: 'Online checks, when no file that decides is left in the list',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByText(CUT)).toBeVisible()
    await expect(found.queryByText(/what runs:$/)).toBeNull()
  },
}

export const Packages: Story = {
  ...story(() => show({ install: 'npm ci', evidence: { packages: { changed: ['package.json', 'package-lock.json'] } } })),
  name: 'This build changed its packages, so they can be installed again',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByText('npm ci')).toBeVisible()
    await expect(found.getByRole('button', { name: 'Install again and run the checks' })).toBeVisible()
  },
}

export const ChangedMeanwhile: Story = {
  ...story(() => show()),
  name: 'New results arrive while the person decides',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await block(canvasElement)
    for (const radios of c.getAllByRole('radiogroup')) await userEvent.click(within(radios).getByRole('radio', { name: 'Met' }))
    await userEvent.click(decisionOf(canvasElement).getByRole('button', { name: /^Accept/ }))
    const note = await decisionOf(canvasElement).findByRole('textbox', { name: 'Why that’s fine' })
    await userEvent.type(note, 'I ran them by hand.')
    const [first] = getState().workAttempts!
    patch('workAttempts', first!.id, { evidence: { ...first!.evidence!, checks: [LINT, ...REST, ...RAN], again: { at: PRESSED.at, install: null } } })
    await userEvent.click(decisionOf(canvasElement).getByRole('button', { name: /^Accept anyway/ }))
    await expect(await decisionOf(canvasElement).findByText('The checks ran again meanwhile. Read their results, then decide.')).toBeVisible()
    await expect(getState().workReviews).toEqual([])
    await expect(decisionOf(canvasElement).getByRole('button', { name: 'Checks: 1 failed' })).toBeVisible()
    await expect(c.getAllByRole('radio', { name: 'Met', checked: true }).length).toBe(c.getAllByRole('radiogroup').length)
    await expect(decisionOf(canvasElement).queryByRole('button', { name: /^Accept anyway/ })).toBeNull()
  },
}

export const AcceptAgain: Story = {
  ...story(() => show()),
  name: 'After new results, accepting asks again and keeps the note',
  play: async context => {
    await ChangedMeanwhile.play!(context)
    const decision = decisionOf(context.canvasElement)
    await userEvent.click(decision.getByRole('button', { name: /^Accept/ }))
    await expect(await decision.findByRole('textbox', { name: 'Why that’s fine' })).toHaveValue('I ran them by hand.')
    await userEvent.click(decision.getByRole('button', { name: /^Accept anyway/ }))
    await waitFor(() => expect(getState().workReviews).toHaveLength(1))
  },
}

export const WaitingAt320: Story = {
  ...inFrame('pages-factory-online--packages', 320, 'Online checks on a small phone'),
  name: 'Online checks at 320',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-online--packages', found => found.querySelector('.fac-rv-online'))
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(320)
    const box = doc.querySelector<HTMLElement>('.fac-rv-online')!
    await expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth + 1)
  },
}

const LONG_NAME = 'Máy tính của Nguyễn Thị Hồng Nhung ở phòng Kỹ thuật tầng 12, Bartholomew-Fitzgeralds-MacBook-Pro-16.local'
const LONG_COMMAND = 'docker compose --file ./infrastructure/environments/staging/docker-compose.integration-tests.override.yml run --rm --env REPORT_ADDRESS=https://reports.northwind-industries-holdings.example.com/projects/client-portal/pipelines/integration/latest?format=junit payment-gateway npm run test:integration -- --reporter=verbose --project="thanh toán quốc tế"'
const LONG_INSTALL = 'pnpm install --frozen-lockfile --registry=https://packages.northwind-industries-holdings.example.com/artifactory/api/npm/npm-virtual-client-portal/'
const PACKAGE_LISTS = Array.from({ length: 84 }, (_, i) => `packages/${i % 3 ? 'khach-hang-doanh-nghiep-va-ca-nhan' : 'BillingReconciliationServiceForInternationalSubsidiaries'}-${i + 1}/package.json`)
const manyChecks = (count: number, ran: boolean): WorkCheck[] => Array.from({ length: count }, (_, i): WorkCheck => {
  const command = i === 0 ? LONG_COMMAND : i === 1 ? 'make x' : `npm run kiểm-tra:cổng-thanh-toán:${i + 1}`
  const base = { name: command.length > 80 ? `${command.slice(0, 79)}…` : command, command, log: null, online: true as const }
  return ran ? { ...base, status: i % 2 ? 'passed' : 'failed', exitCode: i % 2 ? 0 : 137, durationMs: i === 0 ? 3_599_000 : 12, ...(i % 4 === 0 && { reason: `The agent changed ${PACKAGE_LISTS[0]}, which this check runs.`, before: 'passed' as const }) }
    : { ...base, status: 'not_run', exitCode: null, durationMs: null, waits: true as const, reason: i ? 'It waits for the check before it.' : 'It needs the internet, and this build changed the code.' }
})
const INSTALL_OUTPUT = `The install command ended with code 1, so no check ran. The command: ${LONG_INSTALL}\n\n ERR_PNPM_FETCH_404  GET https://packages.northwind-industries-holdings.example.com/artifactory/api/npm/npm-virtual-client-portal/@northwind%2finvoice-reconciliation: Not Found - 404\n\nThis error happened while installing a direct dependency of /work/code\n@northwind/invoice-reconciliation is not in the npm registry.`
const LONG_TARGET = { ...attempt(1).target, machineName: LONG_NAME }
const manyPackages = { files: PACKAGE_LISTS.map(path => ({ path, change: 'modified' as const, added: 1, removed: 1 })), touched: PACKAGE_LISTS.map(path => ({ path, how: 'decides' as const })), packages: { changed: PACKAGE_LISTS.slice(0, 50) } }

export const LongWaiting: Story = {
  ...story(() => show({ evidence: { checks: manyChecks(100, false), ...manyPackages }, attempt: { target: LONG_TARGET }, computer: { name: LONG_NAME, pausedAt: '2026-07-24T05:00:00Z' }, install: LONG_INSTALL })),
  name: 'A hundred checks with long commands wait for a yes',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    await expect(found.getByText('These 84 changed files decide what runs:')).toBeVisible()
    await expect(found.getAllByRole('button', { name: /package\.json$/ }), 'the files stay a short list').toHaveLength(8)
    const more = found.getByRole('button', { name: 'Show all 84' })
    more.focus()
    await userEvent.keyboard('{Enter}')
    await expect(found.getAllByRole('button', { name: /package\.json$/ })).toHaveLength(84)
    await expect(more, 'the button keeps the focus').toHaveFocus()
    await expect(more).toHaveTextContent('Show fewer')
    await expect(found.getAllByRole('listitem').filter(item => /^(docker|make|npm)/.test(item.textContent)), 'every command the person says yes to is there').toHaveLength(100)
  },
}

export const LongResults: Story = {
  ...story(() => show({ evidence: { checks: manyChecks(100, true), ...manyPackages, again: { at: PRESSED.at, install: null } }, attempt: { target: LONG_TARGET, press: { ...PRESSED, state: 'failed', install: true, reason: 'install_failed', error: INSTALL_OUTPUT } }, computer: { name: LONG_NAME }, install: LONG_INSTALL })),
  name: 'A hundred results, and a long output of an install that failed',
  play: async ({ canvasElement }) => {
    const found = await block(canvasElement)
    const why = await found.findByText(/ERR_PNPM_FETCH_404/)
    await expect(why.textContent, 'the output keeps its lines').toBe(INSTALL_OUTPUT)
    await expect(why.querySelector('.fac-cg-hidden-char')).toBeNull()
  },
}

export const LongRunning: Story = {
  ...story(() => show({ evidence: { checks: manyChecks(1, false), ...manyPackages }, attempt: { target: LONG_TARGET, press: PRESSED }, computer: null })),
  name: 'One check runs on a computer with a long name that is gone',
}

const at320 = (id: string, name: string): Story => ({
  ...inFrame(id, 320, name),
  name,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => found.querySelector('.fac-rv-online'))
    const right = doc.querySelector('.fac-rv-checks')!.getBoundingClientRect().right
    const wide = [...doc.querySelectorAll('.fac-rv-checks *')].filter(el => el.getBoundingClientRect().right > right + 1 || (el.matches('button, a') && el.scrollWidth > el.clientWidth + 1))
    await expect(wide.map(el => `${el.className}: ${el.textContent.slice(0, 60)}`), 'nothing is wider than its box').toEqual([])
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(320)
  },
})

export const LongWaitingAt320: Story = at320('pages-factory-online--long-waiting', 'A hundred long checks at 320')
export const LongResultsAt320: Story = at320('pages-factory-online--long-results', 'A hundred results at 320')
export const LongRunningAt320: Story = {
  ...inFrame('pages-factory-online--long-running', 320, 'One long check at 320'),
  name: 'The mark of a state stands beside the first line of a long title',
  play: async context => {
    await at320('pages-factory-online--long-running', '').play!(context)
    const { doc } = await frameReady(context.canvasElement, 'pages-factory-online--long-running', found => found.querySelector('.fac-rv-online'))
    const title = doc.querySelector<HTMLElement>('.fac-rv-online-says b')!
    const mark = title.querySelector('svg')!.getBoundingClientRect()
    const top = title.getBoundingClientRect().top
    await expect(title.offsetHeight, 'the title wraps').toBeGreaterThan(40)
    await expect(Math.abs(mark.top + mark.height / 2 - (top + 10)), 'the middle of the mark is the middle of the first line').toBeLessThanOrEqual(1.5)
  },
}
