import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { CheckPress, Computer, WorkAttempt, WorkCheck, WorkEvidence } from '../../../../../shared/index.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from '../api.ts'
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
  name: 'The computer that built it is gone',
  play: async ({ canvasElement }) => {
    await expect(await (await block(canvasElement)).findByText('Studio Mac is no longer in Legan, and this work is only there.')).toBeVisible()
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
