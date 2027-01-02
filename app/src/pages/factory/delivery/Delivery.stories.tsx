import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentRun, Computer, PullRequest, SpecRevision, WorkAttempt, WorkDelivery, WorkOrder, WorkReview } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { factoryApi, standIn } from '../api.ts'
import { answersAtOnce, slowAnswers } from '../attempts/samples.ts'
import { nowMs } from '../kit/clock.ts'
import { ALL_STAGES } from '../kit/stages.ts'
import { editRecord } from '../kit/useEdits.ts'
import { explain } from '../target/target.ts'

const meta = {
  title: 'Pages/Factory delivery',
  id: 'pages-factory-delivery',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: () => answersAtOnce,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const HEAD = 'c70d2e94b1f0c70d2e94b1f0c70d2e94b1f0c70d'
const REPOSITORY = 'github.com/kestrel/client-portal'
const TITLE = 'Send the reminder email three days before the due date'
const LONG_TITLE = 'Gửi thư nhắc khách hàng trước hạn thanh toán ba ngày cho mọi hóa đơn còn nợ của Công ty_Cổ_phần_Dịch_vụ_Tài_chính_và_Kế_toán_Mây_Đồng_chưa_đối_chiếu'
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString()

const pullRequest = (extra: Partial<PullRequest> = {}): PullRequest => ({
  url: `https://${REPOSITORY}/pull/128`, number: 128, title: `WO-1 ${TITLE}`, branch: 'legan/wo-1-attempt-2', head: HEAD, state: 'open', seenAt: ago(5), ...extra,
})

type Case = { old?: boolean; stage: WorkOrder['stage']; delivery?: Partial<WorkDelivery> | null; run?: Partial<AgentRun>; title?: string; repository?: string; branch?: string; computer?: string; os?: string; redacted?: boolean; onto?: WorkAttempt['onto']; accepted?: boolean; decision?: WorkReview['decision'] }

const setup = ({ old, stage, delivery = null, run, title = TITLE, repository = REPOSITORY, branch = 'legan/wo-1-attempt-2', computer = 'Studio Mac', os = 'macOS 15.2', redacted = false, onto, accepted = true, decision = 'accepted' }: Case) => () => {
  Object.assign(standIn, { reachable: true, refusesEdits: false, waitMs: 0 })
  const pins = { blueprint: { id: 'bpr-1', revision: 2 }, requirements: [{ id: 'rqm-1', revision: 2 }], at: ago(900) }
  const criteria = [{ id: 'c1', text: 'A client gets one email three days before the due date.' }, { id: 'c2', text: 'Running the job twice on the same day sends nothing new.' }]
  const attempt: WorkAttempt = {
    id: 'wor-1:2', order: 'wor-1', project: 'invoices', n: 2, run: 'run-b', session: 'wo-wor-1', state: 'done', title, outOfScope: '', criteria, pins, repository, checks: [], builtOn: null, feedback: [], summary: 'Added the job.', error: null, reason: null, review: 'rev-1', startedAt: ago(90), endedAt: ago(70),
    target: { machine: 'mach-studio', machineName: computer, account: 'acc-1', accountLabel: 'Claude Code Max', accountMachine: 'mach-studio', accountMachineName: computer, agent: 'claude', model: 'sonnet' },
    ...(onto && { onto }),
    evidence: { repository, base: 'a'.repeat(40), head: HEAD, branch, files: [], patch: null, patchTruncated: false, checks: [{ name: 'Tests', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 900, log: null }, { name: 'Lint', command: 'npm run lint', status: 'not_run', exitCode: null, durationMs: null, log: null }], redacted },
  }
  const order: WorkOrder = {
    id: 'wor-1', key: 'WO-1', project: 'invoices', title, body: [{ id: 'b1', type: 'p', text: 'Add the hourly job.' }], outOfScope: 'The email template.', criteria, ready: true, repository, target: null, pins, stage, attempts: 2,
    latestAttempt: attempt.id, acceptedAttempt: accepted ? attempt.id : null, latestDelivery: delivery ? 'dlv-1' : null, createdAt: ago(1000), updatedAt: ago(60),
  }
  const review = { id: 'rev-1', order: order.id, attempt: attempt.id, n: 2, decision, findings: [], note: '', criteria: [], unproved: [], proposal: null, guidance: null, at: ago(65), by: 'mv' } as WorkReview
  const made: WorkDelivery = { id: 'dlv-1', order: order.id, attempt: attempt.id, n: 1, run: 'run-d', state: 'queued', repository, branch, head: HEAD, pullRequest: null, error: null, reason: null, startedAt: ago(10), endedAt: null, ...delivery }
  const revision = (kind: SpecRevision['kind'], of: string, key: string, name: string): SpecRevision => ({ id: `${of}:2`, kind, of, key, project: 'invoices', n: 2, title: name, criteria: [], requirements: [], mark: 'm', at: ago(950), by: 'mv', cause: 'approved' })
  update(s => ({
    workOrders: [order], workAttempts: made.attempt === attempt.id ? [attempt] : [{ ...attempt, n: 1, id: made.attempt, review: null }, attempt], workReviews: [review], workDeliveries: delivery ? [made] : [],
    factoryRevisions: [revision('requirement', 'rqm-1', 'REQ-1', 'Remind clients before an invoice is due'), revision('blueprint', 'bpr-1', 'BP-1', 'Send reminders from an hourly job')],
    computers: [{ id: 'mach-studio', name: computer, os, status: 'online', lastSeenAt: ago(0), agents: [], ...(old ? { runnerVersion: '0.2.18' } : { runnerVersion: '9.0.0', pullOptions: true }), updateAvailable: false, repos: [{ key: repository, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [] }] } as Computer],
    agentRuns: run ? [...(s.agentRuns ?? []), { id: 'run-d', session: 'wo-wor-1', state: 'running', queuedReason: null, error: null, ...run } as AgentRun] : s.agentRuns ?? [],
  }))
}

const at = (options: Case) => page('/work-order/WO-1', { setup: setup(options) })
const section = (canvas: HTMLElement) => within(canvas).findByRole('region', { name: 'Pull request' })

const delivered = (extra: Partial<PullRequest> = {}): Case => ({ stage: 'delivered', delivery: { state: 'delivered', pullRequest: pullRequest(extra), endedAt: ago(5) } })

export const Accepted: Story = {
  ...at({ stage: 'accepted' }),
  name: 'Accepted: the pull request can be read before it is opened, and Deliver opens one',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = await section(canvasElement)
    await expect(within(card).getByText('Not opened yet')).toBeVisible()
    await expect(within(card).queryByRole('link', { name: /#128/ })).toBeNull()
    await userEvent.click(within(card).getByRole('button', { name: 'What it says' }))
    await expect(await within(card).findByRole('region', { name: 'Pull request text' })).toHaveTextContent('Lint: **Not run**')
    await expect(canvas.getByText('Opens a pull request in kestrel/client-portal from attempt 2. Legan doesn’t merge it.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Deliver' }))
    await waitFor(() => expect(within(canvas.getByRole('region', { name: 'Next step' })).getByRole('button', { name: /Open pull request$/ })).toBeDisabled())
    await expect(await canvas.findByRole('link', { name: 'Open pull request' }, { timeout: 5000 })).toHaveAttribute('href', `https://${REPOSITORY}/pull/128`)
    await expect(within(card).getByText('Open')).toBeVisible()
  },
}

export const HoldsKey: Story = {
  ...at({ stage: 'accepted', redacted: true }),
  name: 'Accepted with what looks like a key: the page says what delivering would publish',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('These changes contain what looks like a key')).toBeVisible()
  },
}

export const Offline: Story = {
  ...page('/work-order/WO-1', { setup: () => { setup({ stage: 'accepted' })(); standIn.reachable = false } }),
  name: 'Accepted while offline: nothing is delivered, and both actions can be tried again',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = await section(canvasElement)
    await userEvent.click(within(card).getByRole('button', { name: 'What it says' }))
    await expect(await within(card).findByRole('alert')).toHaveTextContent('Couldn’t load this.')
    await userEvent.click(canvas.getByRole('button', { name: 'Deliver' }))
    await waitFor(() => expect(screen.getByText('No answer from Legan')).toBeVisible())
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Deliver' })).toBeEnabled())
    await expect(within(card).getByText('Not opened yet')).toBeVisible()
    standIn.reachable = true
    await userEvent.click(within(card).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(within(card).getByRole('region', { name: 'Pull request text' }), 'the text has faded in').toBeVisible())
  },
}

export const DeliverNotSent: Story = {
  ...at({ stage: 'accepted' }),
  name: 'Deliver while an edit can’t be saved: nothing is sent',
  play: async ({ canvasElement }) => {
    const deliver = await within(canvasElement).findByRole('button', { name: 'Deliver' })
    standIn.reachable = false
    editRecord('workOrders', 'wor-1', { outOfScope: 'Refunds.' })
    await userEvent.click(deliver)
    await waitFor(() => expect(screen.getByText('Not sent. Try again later.')).toBeVisible())
    await expect(getState().workDeliveries).toHaveLength(0)
    standIn.reachable = true
    await waitFor(() => expect(deliver).toBeEnabled())
    await userEvent.click(deliver)
    await waitFor(() => expect(getState().workDeliveries).toHaveLength(1))
  },
}

const deliverIds: string[] = []
const failsUnseen = () => {
  const all = factoryApi()
  const before = all.deliverAttempt
  deliverIds.length = 0
  all.deliverAttempt = async (_, { requestId }) => {
    deliverIds.push(requestId)
    const id = `dlv-${deliverIds.length + 1}`
    update(s => ({ workDeliveries: [...s.workDeliveries!, { ...s.workDeliveries![0]!, id, n: deliverIds.length + 1 }] }))
    patch('workOrders', 'wor-1', { latestDelivery: id })
    throw new ApiError({ code: 'network', message: '', status: 0 })
  }
  return () => { all.deliverAttempt = before }
}
const REFUSED_PUSH: Case = { stage: 'delivery_failed', delivery: { state: 'failed', reason: 'push_refused', error: 'GitHub refused the push.', endedAt: ago(5) } }
export const DeliverAgainAfterLost: Story = {
  ...page('/work-order/WO-1', { setup: setup(REFUSED_PUSH), beforeEach: failsUnseen }),
  name: 'Deliver again asks for a new delivery when the one without an answer failed',
  play: async ({ canvasElement }) => {
    const again = await within(canvasElement).findByRole('button', { name: 'Deliver again' })
    await userEvent.click(again)
    await waitFor(() => expect(deliverIds).toHaveLength(1))
    await waitFor(() => expect(again).toBeEnabled())
    await userEvent.click(again)
    await waitFor(() => expect(deliverIds).toHaveLength(2))
    await expect(deliverIds[0]).not.toBe(deliverIds[1])
  },
}

export const Delivering: Story = {
  ...at({ stage: 'delivering', delivery: {}, run: { state: 'running' } }),
  name: 'Delivering',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Opening the pull request.')).toBeVisible()
  },
}

const PRESSABLE = 'a, button, input, textarea, [contenteditable=true]'

const placesAbove = (canvas: HTMLElement) => {
  const below = canvas.querySelector('section[aria-label="Pull request"]')!
  const record = canvas.querySelector<HTMLElement>('.wo-record')!
  return new Map([...record.querySelectorAll<HTMLElement>(PRESSABLE)]
    .filter(one => one.checkVisibility() && !below.contains(one) && !(below.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING))
    .map(one => {
      const { x, y } = one.getBoundingClientRect()
      return [(one.getAttribute('aria-label') ?? one.textContent!).replace(/^Stage: .*/, 'Stage'), `${Math.round(x)},${Math.round(y)}`]
    }))
}

export const PullRequestArrives: Story = {
  ...at({ stage: 'delivering', delivery: {}, run: { state: 'running' } }),
  name: 'When the pull request appears, nothing a person may press moves',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Opening the pull request.')).toBeVisible()
    await section(canvasElement)
    await new Promise(done => setTimeout(done, 600))
    const before = placesAbove(canvasElement)
    patch('workDeliveries', 'dlv-1', { state: 'delivered', pullRequest: pullRequest(), endedAt: ago(0) })
    patch('workOrders', 'wor-1', { stage: 'delivered' })
    await expect(await canvas.findByRole('link', { name: 'Open pull request' })).toBeVisible()
    await new Promise(done => setTimeout(done, 600))
    const after = placesAbove(canvasElement)
    await expect([...before].filter(([name, place]) => after.get(name) !== place).map(([name, place]) => `${name}: ${place} to ${after.get(name)}`).join('; ')).toBe('')
  },
}

export const DeliveringWaits: Story = {
  ...at({ stage: 'delivering', delivery: {}, run: { state: 'queued', queuedCause: 'chosen_offline', queuedReason: '“Studio Mac” is offline. Wake it up, and the work begins.' } }),
  name: 'Delivering, waiting for a computer that is offline, can be stopped',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Studio Mac is offline. The delivery starts when it’s back.')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Stop delivery' })).toBeEnabled()
  },
}

const failed = (reason: string, error: string, extra: Partial<Case> = {}) => at({ stage: 'delivery_failed', delivery: { state: 'failed', reason, error, endedAt: ago(2) }, ...extra })

export const SignedOut: Story = {
  ...failed('gh_signed_out', 'gh is signed out of GitHub on this computer.'),
  name: 'Delivery failed: signed out, and delivering again works',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('GitHub’s command line is signed out on Studio Mac')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Copy gh auth login' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Build again' }), 'nothing to build again for').toBeNull()
    await expect(canvas.queryByText(explain('no_accounts').says), 'no advice about a build').toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Deliver again' }))
    await expect(await canvas.findByRole('link', { name: 'Open pull request' }, { timeout: 5000 })).toBeVisible()
    await expect(canvas.queryByText('GitHub’s command line is signed out on Studio Mac')).toBeNull()
  },
}

export const CutOff: Story = {
  ...failed('runner_restarted', '“Studio Mac” restarted while Legan was working, so this did not finish.'),
  name: 'Delivery failed: cut off, so the page doesn’t claim that nothing was opened',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Studio Mac restarted during the delivery')).toBeVisible()
    await expect(canvas.getByText(/Legan doesn’t know whether the pull request was opened\./)).toBeVisible()
    const card = await section(canvasElement)
    await expect(within(card).getByText('Not known')).toBeVisible()
    await expect(within(card).queryByText('Not opened yet')).toBeNull()
    await expect(canvas.getByRole('button', { name: 'Deliver again' })).toBeEnabled()
  },
}

export const StoppedBeforeItStarted: Story = {
  ...failed('stopped', 'The delivery was stopped before it started. Deliver again when you’re ready.', { run: { state: 'stopped', claimedAt: null, endedAt: ago(2) } }),
  name: 'Delivery stopped before a computer took it: nothing was opened, and the page says so',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('The delivery was stopped')).toBeVisible()
    await expect(canvas.getByText('This delivery hadn’t started. Deliver again when you’re ready.')).toBeVisible()
    await expect(canvas.queryByText(/Legan doesn’t know whether the pull request was opened\./)).toBeNull()
    await expect(within(await section(canvasElement)).getByText('Not opened yet')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Deliver again' })).toBeEnabled()
  },
}

export const NotListedYet: Story = {
  ...failed('pull_request_refused', 'GitHub took the pull request but doesn\'t list it yet. Try again, and Legan will link it.'),
  name: 'Delivery failed: GitHub doesn’t list the pull request yet, so the page doesn’t claim that GitHub refused it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Legan couldn’t confirm the pull request')).toBeVisible()
    await expect(canvas.queryByText('GitHub refused the pull request')).toBeNull()
    await expect(within(await section(canvasElement)).getByText('Not known')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Deliver again' })).toBeEnabled()
  },
}

const limited = (error: string, elapsed: number) => page('/work-order/WO-1', {
  setup: () => {
    const endedAt = new Date(nowMs() - elapsed * 60000).toISOString()
    setup({ stage: 'delivery_failed', delivery: { state: 'failed', reason: 'pull_request_refused', error, endedAt } })()
  },
})
const taken = "GitHub took the pull request. GitHub's hourly limit is used up. Wait up to 23 minutes, then try again."

export const LimitAhead: Story = {
  ...limited(taken, 2),
  name: 'GitHub took the pull request and the page says when to deliver again',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/^GitHub took the pull request\. The GitHub account on Studio Mac can’t send more requests until .*\d+:\d\d.*\. Deliver again after that\.$/)).toBeVisible()
  },
}

export const LimitPassed: Story = {
  ...limited(taken, 25),
  name: 'GitHub took the pull request and the reset time has passed',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Legan couldn’t confirm the pull request')).toBeVisible()
    await expect(canvas.getByText('GitHub took the pull request. GitHub’s hourly limit was used up, and was due to reset by now. Deliver again.')).toBeVisible()
  },
}

export const LimitAfterHour: Story = {
  ...limited("GitHub's hourly limit is used up. Wait up to an hour, then try again.", 65),
  name: 'An hour has passed without a specific reset time',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('GitHub’s hourly limit was used up')).toBeVisible()
    await expect(canvas.getByText('It was due to reset by now. Deliver again.')).toBeVisible()
  },
}

export const HourlyLimit: Story = {
  ...limited('GitHub couldn\'t answer about kestrel/client-portal. GraphQL: API rate limit already exceeded for user ID 123.', 2),
  name: 'Delivery failed: GitHub’s hourly limit is used up, so the page says to wait',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('GitHub’s hourly limit is used up')).toBeVisible()
    await expect(canvas.getByText(/Wait up to an hour, then deliver again\.$/)).toBeVisible()
    await expect(within(await section(canvasElement)).getByText('Not known')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Deliver again' })).toBeEnabled()
  },
}

export const Refused: Story = { ...failed('push_refused', 'GitHub refused the push. Changes must be made through a pull request with signed commits'), name: 'Delivery failed: GitHub refused the branch' }

export const Moved: Story = {
  ...failed('branch_moved', 'The branch has other commits.'),
  name: 'Delivery failed: someone changed the branch, so deliver again after removing it, or build again once an account is connected',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(/The new build needs its own review\./)).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Deliver again' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Open accounts' }))
    await waitFor(() => expect(getRoute().path).toBe('/router/computer/mach-studio'))
    await waitFor(() => expect(canvasElement.querySelector('[data-part="account"][data-pointed]')).toHaveFocus())
    await expect(canvas.getByRole('link', { name: /^Back to / })).toBeVisible()
    await expect(getState().workAttempts, 'nothing was built').toHaveLength(1)
  },
}

export const BuildAgainWithoutAccount: Story = {
  ...failed('branch_moved', 'The branch has other commits.'),
  globals: { theme: 'light' },
  name: 'Build again explains which account is needed beside the button',
  play: async ({ canvasElement }) => {
    const again = await within(canvasElement).findByRole('button', { name: 'Build again' })
    const note = within(again.closest<HTMLElement>('[role="note"]')!)
    await userEvent.click(again)
    const reason = explain('no_accounts').says
    await expect(again).toHaveAttribute('aria-description', reason)
    await expect(note.getByText(reason)).toBeVisible()
    const next = within(within(canvasElement).getByRole('region', { name: 'Next step' }))
    await expect(next.getByRole('button', { name: 'Deliver again' })).toBeVisible()
    await expect(next.queryByText(reason)).toBeNull()
    await expect(note.getByRole('button', { name: 'Open accounts' })).toBeVisible()
    await expect(getRoute().path).toBe('/work-order/WO-1')
    await expect(getState().workAttempts).toHaveLength(1)
  },
}

export const ComputerRemoved: Story = {
  ...page('/work-order/WO-1', { setup: () => {
    setup({ stage: 'delivery_failed', delivery: { state: 'failed', reason: 'machine_revoked', error: '“Studio Mac” is no longer linked to Legan.', endedAt: ago(2) } })()
    update(s => ({
      computers: s.computers!.map(one => ({ ...one, id: 'mach-desk', name: 'Workstation', agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }] })),
      agentAccounts: [{ id: 'acc-2', machine: 'mach-desk', agent: 'claude', method: 'claude.ai', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: ago(900), checkedAt: null, expiresAt: null }],
      workOrders: s.workOrders!.map(one => ({ ...one, target: { machine: 'mach-studio', account: 'acc-1', model: null } })),
    }))
  } }),
  name: 'Delivery failed: the computer was removed, so delivering again is not offered and Build again offers another computer',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Studio Mac was removed')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Deliver again' })).toBeNull()
    await expect(canvas.getByText('The computer you chose was removed from Legan.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Build again' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Choose computer' }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await waitFor(() => expect(menu.getByText('Workstation')).toBeVisible())
    await expect(menu.queryByText('Studio Mac')).toBeNull()
    await expect(getState().workAttempts, 'nothing was built').toHaveLength(1)
  },
}

export const BuildAgainWaits: Story = {
  ...failed('branch_moved', 'The branch has other commits.'),
  name: 'Delivery failed: Build again pressed while Legan checks the computer builds once',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const again = await canvas.findByRole('button', { name: 'Build again' })
    const arrive = slowAnswers()
    update(s => ({
      computers: s.computers!.map(one => ({ ...one, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }] })),
      agentAccounts: [{ id: 'acc-1', machine: 'mach-studio', agent: 'claude', method: 'claude.ai', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: ago(900), checkedAt: null, expiresAt: null }],
      workOrders: s.workOrders!.map(one => ({ ...one, target: { machine: 'mach-studio', account: 'acc-1', model: null } })),
    }))
    await new Promise(resolve => setTimeout(resolve, 300))
    await expect(within(again.closest<HTMLElement>('[role="note"]')!).queryByRole('status')).toBeNull()
    await userEvent.dblClick(again)
    await waitFor(() => expect(again, 'the press is waiting').toHaveAttribute('aria-busy', 'true'))
    await expect(getState().workAttempts).toHaveLength(1)
    arrive()
    await waitFor(() => expect(getState().workAttempts).toHaveLength(2))
    await expect(getState().workOrders?.[0]?.stage).toBe('queued')
  },
}

const REASONS = ['branch_moved', 'pull_request_closed', 'commit_missing', 'machine_revoked', 'gh_missing', 'push_refused', 'not_github', 'stopped']
const SHOWN = [...ALL_STAGES.filter(stage => stage !== 'delivery_failed').map(stage => ({ stage, reason: null })), ...REASONS.map(reason => ({ stage: 'delivery_failed' as const, reason }))]
const BUILDS: ReadonlySet<string> = new Set(['ready', 'failed', 'changes_requested', 'closed', 'branch_moved', 'pull_request_closed', 'commit_missing', 'machine_revoked'])

export const EveryBuildSaysItsPrice: Story = {
  ...at({ stage: 'ready' }),
  name: 'In every state with a Build button, the page names the account that costs money once',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const { stage, reason } of SHOWN) {
      const title = `Order that is ${reason ?? stage}`
      setup({ stage, title, delivery: reason ? { state: 'failed', reason, error: 'It did not work.', endedAt: ago(2) } : null })()
      update(s => ({
        computers: s.computers!.map(one => ({ ...one, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }] })),
        agentAccounts: [{ id: 'acc-1', machine: 'mach-studio', agent: 'claude', method: 'api_key', plan: null, label: 'API key', state: 'ready', connectedAt: ago(900), checkedAt: null, expiresAt: null }],
        workOrders: s.workOrders!.map(one => ({ ...one, target: { machine: 'mach-studio', account: 'acc-1', model: null } })),
      }))
      const count = BUILDS.has(reason ?? stage) ? 1 : 0
      await waitFor(() => {
        expect(canvasElement).toHaveTextContent(title)
        expect(canvas.queryAllByRole('button', { name: /^Build( again| attempt \d+)?$/ }), title).toHaveLength(count)
        expect(canvas.queryAllByText('Claude Code, API key costs money for each use.'), title).toHaveLength(count)
      })
    }
  },
}

export const Delivered: Story = {
  ...at(delivered()),
  name: 'Delivered: the link, the state GitHub gave, and the whole trace',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = await section(canvasElement)
    await expect(within(card).getAllByRole('link').map(link => link.textContent)).toEqual([`WO-1 ${TITLE} #128`, 'REQ-1 revision 2', 'BP-1 revision 2', 'WO-1', 'Attempt 2', '#128'])
    await expect(card).not.toHaveTextContent(/merged|deployed|live/i)
    await expect(within(card).getByText(/^Last checked .+ by Studio Mac$/)).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^Deliver/ })).toBeNull()
    await userEvent.click(within(card).getByRole('button', { name: 'Check GitHub' }))
    await waitFor(() => expect(within(card).getByText(/Seen just now/)).toBeInTheDocument())
  },
}

export const CannotCheck: Story = {
  ...at({ stage: 'delivered', delivery: { state: 'delivered', pullRequest: pullRequest({ seenAt: ago(300) }), endedAt: ago(400), unseen: { at: ago(30), reason: 'gh_signed_out', error: 'gh is signed out of GitHub on this computer.' } } }),
  name: 'Delivered, and the computer can no longer ask GitHub: why, and what to do',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Legan can’t check this pull request now')).toBeVisible()
    await expect(canvas.getByText('GitHub’s command line is signed out on Studio Mac. Sign in there, then choose Check GitHub.')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Copy gh auth login' })).toBeVisible()
    await expect(within(await section(canvasElement)).getByRole('button', { name: 'Check GitHub' })).toBeEnabled()
  },
}

export const CannotCheckLimit: Story = {
  ...at({ stage: 'delivered', delivery: { state: 'delivered', pullRequest: pullRequest({ seenAt: ago(300) }), endedAt: ago(400), unseen: { at: ago(180), reason: 'pull_request_refused', error: 'GitHub’s hourly limit was used up at the last check.' } } }),
  name: 'Delivered, and the last check met GitHub’s hourly limit: the page names no waiting time',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Legan can’t check this pull request now')).toBeVisible()
    await expect(within(await section(canvasElement)).getByRole('button', { name: 'Check GitHub' })).toBeEnabled()
    await expect(canvas.getByText('GitHub’s hourly limit was used up at the last check. Choose Check GitHub to try again.')).toBeVisible()
  },
}

export const Merged: Story = {
  ...at(delivered({ state: 'merged', head: 'd'.repeat(40) })),
  name: 'Delivered, then merged on GitHub with commits added by a person',
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText('Merged')).toBeVisible()
    await expect(within(card).getByText('It has commits that were added after you accepted the work.')).toBeVisible()
    await expect(within(card).queryByRole('button', { name: 'Check GitHub' })).toBeNull()
  },
}

export const ClosedPull: Story = {
  ...at({ ...delivered({ state: 'closed' }), stage: 'closed' }),
  name: 'Closed without a merge: open it again and check, or build again',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Closed without a merge', { selector: '.callout-title' })).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open pull request #128' })).toHaveAttribute('href', pullRequest().url)
    await expect(canvas.getByRole('button', { name: 'Build again' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^Deliver/ })).toBeNull()
    await expect(canvas.getAllByRole('button', { name: 'Check GitHub' }), 'there is one place to check').toHaveLength(1)
    await section(canvasElement)
  },
}

export const OpenedLate: Story = {
  ...at({ stage: 'canceled', delivery: { state: 'failed', reason: 'opened_late', error: 'Pull request #128 is open, though you decided against this work.', pullRequest: pullRequest(), endedAt: ago(5) } }),
  name: 'A pull request that is open for a canceled work order is linked, not called delivered',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Pull request #128 is still open')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open pull request #128' })).toHaveAttribute('href', pullRequest().url)
    await expect(canvas.getByRole('button', { name: 'Reopen' })).toBeVisible()
  },
}

export const LostCommit: Story = {
  ...at(delivered({ lost: true, head: 'd'.repeat(40) })),
  name: 'The accepted commit is gone from the pull request, and the page names it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('The accepted commit is no longer in this pull request')).toBeVisible()
    await expect(canvas.getByText(/^Restore commit c70d2e9 on the branch/)).toBeVisible()
    await expect(canvas.queryByText(/It has commits that were added/)).toBeNull()
    await expect(canvas.getAllByRole('button', { name: 'Check GitHub' })).toHaveLength(1)
  },
}

export const MergedWithout: Story = {
  ...at(delivered({ state: 'merged', lost: true, head: 'd'.repeat(40) })),
  name: 'Merged without the accepted commit: there is nothing left to check',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('This pull request was merged without the accepted commit')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open pull request #128' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Check GitHub' })).toBeNull()
  },
}

export const OtherHost: Story = {
  ...at({ stage: 'accepted', repository: 'git.example/kestrel/client-portal' }),
  name: 'Accepted outside GitHub: the page says where the branch is and offers no Deliver',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('The branch legan/wo-1-attempt-2 is on Studio Mac. Legan opens pull requests only on github.com.')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^Deliver/ })).toBeNull()
    await expect(canvas.queryByRole('region', { name: 'Pull request' })).toBeNull()
  },
}

const LONG: Partial<Case> = {
  title: LONG_TITLE, repository: 'github.com/kestrel-financial-services-holdings/cong-thong-tin-khach-hang-doanh-nghiep-dong-nam-a', branch: 'legan/wo-1048576-attempt-2-with-a-suffix-that-never-breaks',
  computer: 'Máy tính của Nguyễn Thị Phương Thảo Trần-Hoàng ở văn phòng', os: 'Ubuntu 24.04',
}

export const WorstCase: Story = { ...failed('gh_missing', 'The GitHub command line tool, gh, is not installed on this computer.', LONG), name: 'Delivery failed with long Vietnamese names' }

const narrow = (id: string, name: string): Story => ({
  ...inFrame(`pages-factory-delivery--${id}`, 320, name),
  name,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-factory-delivery--${id}`, found => found.querySelector('.dlv-card'))
    const card = doc.querySelector('.dlv-card')!
    await expect(card.scrollWidth, 'nothing in the card is cut').toBeLessThanOrEqual(card.clientWidth)
    await expect(card.getBoundingClientRect().right, 'the card stays on screen').toBeLessThanOrEqual(320)
    const title = card.querySelector('.dlv-words')!.getBoundingClientRect()
    await expect(title.width, 'the title has the whole width of the card').toBeGreaterThan(card.clientWidth - 40)
  },
})
export const WorstCaseAt320 = narrow('worst-case', 'Long names at 320 px')
export const DeliveredAt320 = narrow('delivered', 'Delivered at 320 px')

export const RequestChanges: Story = {
  ...at(delivered()),
  name: 'Delivered with an open pull request: Request changes opens the review',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const next = within(canvas.getByRole('region', { name: 'Next step' }))
    const ask = next.getByRole('link', { name: 'Request changes' })
    const open = next.getByRole('link', { name: 'Open pull request' })
    await expect(open.className).toMatch(/\bprimary\b/)
    await expect(ask.className).not.toMatch(/\bprimary\b/)
    ask.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().query['ask']).toBe('changes'))
    await expect(getRoute().path).toBe('/work-order/WO-1/review')
    await expect(getRoute().query['attempt']).toBe('2')
  },
}

export const RequestChangesStill: Story = at(delivered())

export const RequestChangesAt320: Story = {
  ...inFrame('pages-factory-delivery--request-changes-still', 320, 'Request changes at 320 px'),
  name: 'Request changes at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-delivery--request-changes-still', found => found.querySelector('.wo-next-acts'))
    const acts = doc.querySelector('.wo-next-acts')!
    await expect(acts.scrollWidth, 'the next step wraps').toBeLessThanOrEqual(acts.clientWidth)
    await expect(acts.getBoundingClientRect().right, 'the next step stays on screen').toBeLessThanOrEqual(320)
  },
}

export const UpdatePullRequest: Story = {
  ...at({ stage: 'accepted', onto: { number: 128, head: HEAD }, delivery: { state: 'delivered', pullRequest: pullRequest(), endedAt: ago(20) } }),
  name: 'Accepted follow-up: Update pull request adds one commit',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Update pull request' })).toBeVisible()
    await expect(canvas.getByText('Adds one commit to pull request #128. Legan doesn’t merge it.')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Deliver' })).toBeNull()
    await expect(canvas.getByText('Builds on pull request #128. Changes other people made stay.')).toBeVisible()
  },
}

export const Updating: Story = {
  ...at({ stage: 'delivering', onto: { number: 128, head: HEAD }, delivery: { pullRequest: pullRequest() }, run: { state: 'running' } }),
  name: 'Delivering a follow-up says it is adding one commit',
  play: async ({ canvasElement }) => {
    const note = await within(canvasElement).findByText('Adding one commit to pull request #128.')
    await expect(note).toBeVisible()
    await expect(note.closest('[role=status]'), 'a screen reader hears it').not.toBeNull()
  },
}

export const TargetRewritten: Story = {
  ...at({ stage: 'delivery_failed', onto: { number: 128, head: HEAD, resolve: true, target: 'main' }, delivery: { state: 'failed', reason: 'target_rewritten', error: 'The commit is no longer on main.', pullRequest: pullRequest(), endedAt: ago(2) } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Resolve again' })).toBeVisible())
    await expect(canvas.queryByRole('button', { name: /Deliver again/ })).toBeNull()
  },
}

export const PullMoved: Story = {
  ...at({ stage: 'delivery_failed', onto: { number: 128, head: HEAD }, delivery: { state: 'failed', reason: 'pull_request_moved', error: 'Pull request #128 got new commits, so build again on top of them.', pullRequest: pullRequest(), endedAt: ago(2) } }),
  name: 'The pull request gained commits: build again, and the pull request stays open',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = await section(canvasElement)
    await expect(within(card).getByText('Open')).toBeVisible()
    await expect(canvas.queryByText('Not opened yet')).toBeNull()
    await expect(canvas.getByText('The pull request has new commits')).toBeVisible()
    await expect(canvas.getByText(/Nothing was changed on GitHub\. Build again on top of them\./)).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Build again' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /Deliver again/ })).toBeNull()
    await expect(canvas.queryByText(/Remove the branch/)).toBeNull()
  },
}
export const ClosedPullAt320 = narrow('closed-pull', 'Closed without a merge at 320 px')

const LONG_CHECK = `Typecheck_${'x'.repeat(160)}`
const failedChecks: PullRequest['checks'] = {
  state: 'failed', passed: 12, failed: 2, waiting: 0,
  failing: [
    { name: 'Lint', url: 'https://github.com/kestrel/client-portal/actions/runs/1' },
    { name: LONG_CHECK, url: 'https://github.com/kestrel/client-portal/actions/runs/2' },
  ],
}

export const ChecksFailed: Story = {
  ...at(delivered({ draft: true, review: 'changes_requested', checks: failedChecks })),
  name: 'Checks failed, with changes requested',
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText('2 of 14 checks failed')).toBeVisible()
    await expect(within(card).getByText('Changes requested')).toBeVisible()
    await expect(within(card).getByText('Draft')).toBeVisible()
    await expect(within(card).getByRole('link', { name: 'Lint' })).toHaveAttribute('href', failedChecks.state === 'failed' ? failedChecks.failing[0]?.url : '')
    await expect(within(card).getByRole('link', { name: LONG_CHECK })).toHaveAttribute('href', 'https://github.com/kestrel/client-portal/actions/runs/2')
    await expect(within(card).getByText('2 of 14 checks failed').closest('.dlv-fact')).toHaveAttribute('data-tone', 'bad')
    await expect(within(card).getByText('Changes requested').closest('.dlv-fact')).toHaveAttribute('data-tone', 'bad')
    await expect(within(card).getByText('Draft').closest('.dlv-fact')).not.toHaveAttribute('data-tone')
    const next = within(canvasElement).getByRole('region', { name: 'Next step' })
    const ask = within(next).getByRole('link', { name: 'Request changes' })
    const open = within(next).getByRole('link', { name: 'Open pull request' })
    await expect(ask.className).toMatch(/\bprimary\b/)
    await expect(open.className).not.toMatch(/\bprimary\b/)
  },
}

export const ChecksPassed: Story = {
  ...at(delivered({ review: 'approved', checks: { state: 'passed', passed: 14, failed: 0, waiting: 0, failing: [] } })),
  name: 'All checks passed, and approved',
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText('All 14 checks passed')).toBeVisible()
    await expect(within(card).getByText('Approved')).toBeVisible()
    await expect(within(card).getByText('All 14 checks passed').closest('.dlv-fact')).toHaveAttribute('data-tone', 'good')
    await expect(within(card).getByText('Approved').closest('.dlv-fact')).toHaveAttribute('data-tone', 'good')
  },
}

export const ChecksWaiting: Story = {
  ...at(delivered({ checks: { state: 'waiting', passed: 3, failed: 0, waiting: 2, failing: [] } })),
  name: 'Checks still running',
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText('Checks still running')).toBeVisible()
    await expect(card.querySelector('[data-tone]')).toBeNull()
  },
}

export const ChecksUnreadable: Story = {
  ...at(delivered({ checks: { state: 'unreadable' }, merge: 'unknown' })),
  name: 'Checks can’t be read with this sign-in',
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText('Legan can’t read checks with this GitHub sign-in')).toBeVisible()
    await expect(card.querySelector('[data-tone]')).toBeNull()
    await expect(within(card).queryByText(/unknown|passed|Conflicts/)).toBeNull()
  },
}

export const Conflicts: Story = {
  ...page('/work-order/WO-1', { setup: () => {
    setup(delivered({ merge: 'conflicts' }))()
    update(s => ({
      computers: s.computers!.map(one => ({ ...one, runnerVersion: '0.3.0', agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }] })),
      agentAccounts: [{ id: 'acc-1', machine: 'mach-studio', agent: 'claude', method: 'claude.ai', plan: 'Max', label: 'Claude Code Max', state: 'ready', connectedAt: ago(1), checkedAt: null, expiresAt: null }],
    }))
  } }),
  name: 'Conflicts with the default branch',
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText('Conflicts with the default branch')).toBeVisible()
    await expect(within(card).getByText('Conflicts with the default branch').closest('.dlv-fact')).toHaveAttribute('data-tone', 'bad')
    const next = within(canvasElement).getByRole('region', { name: 'Next step' })
    const ask = within(next).getByRole('link', { name: 'Request changes' })
    const open = within(next).getByRole('link', { name: 'Open pull request' })
    await expect(open.className).not.toMatch(/\bprimary\b/)
    await expect(ask.className).not.toMatch(/\bprimary\b/)
    await waitFor(() => expect(within(next).getByRole('button', { name: 'Resolve conflicts' })).toBeEnabled())
  },
}

export const NotAdded: Story = {
  ...at({ stage: 'delivered', accepted: false, decision: 'changes_requested', delivery: { state: 'delivered', pullRequest: pullRequest({ state: 'merged' }), endedAt: ago(5) } }),
  name: 'Merged pull request: the last request was not added',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = await section(canvasElement)
    await expect(within(card).getByText('Merged')).toBeVisible()
    const next = within(canvas.getByRole('region', { name: 'Next step' }))
    const open = next.getByRole('link', { name: 'Open pull request' })
    await expect(open.className).toMatch(/\bprimary\b/)
    await expect(next.queryByRole('link', { name: 'Request changes' })).toBeNull()
    await expect(next.getByText('The last follow-up or request was not added.')).toBeVisible()
    await expect(next.queryByText(/^Delivered /)).toBeNull()
    open.focus()
    await expect(open).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(open).toHaveFocus()
  },
}

export const NotAddedAt390: Story = {
  ...inFrame('pages-factory-delivery--not-added', 390, 'A merged request that was not added, at 390 px'),
  name: 'Merged request not added, at 390 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-delivery--not-added', found => found.querySelector('.wo-next-acts'))
    const acts = doc.querySelector('.wo-next-acts')!
    await expect(acts.scrollWidth, 'the next step wraps').toBeLessThanOrEqual(acts.clientWidth)
    await expect(acts.getBoundingClientRect().right, 'the next step stays on screen').toBeLessThanOrEqual(390)
    const open = [...doc.querySelectorAll('a')].find(link => link.textContent === 'Open pull request')!
    open.focus()
    await expect(doc.activeElement).toBe(open)
  },
}

export const ChecksFailedAt320: Story = {
  ...inFrame('pages-factory-delivery--checks-failed', 320, 'Failed checks on a phone'),
  name: 'Failed checks at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-delivery--checks-failed', found => found.querySelector('.dlv-card'))
    const card = doc.querySelector('.dlv-card')!
    await expect(card.scrollWidth, 'nothing in the card is cut').toBeLessThanOrEqual(card.clientWidth)
    await expect(card.getBoundingClientRect().right, 'the card stays on screen').toBeLessThanOrEqual(320)
    const name = [...doc.querySelectorAll('a')].find(link => (link.textContent ?? '').startsWith('Typecheck_'))!
    await expect(name.scrollWidth, 'a long check name stays in the card').toBeLessThanOrEqual(card.clientWidth)
  },
}

const failedUpdate = (lost: boolean): Story => ({
  ...at({ stage: lost ? 'delivery_failed' : 'closed', onto: { number: 128, head: HEAD }, delivery: { state: 'failed', reason: 'pull_request_closed', pullRequest: pullRequest({ state: lost ? 'open' : 'closed', ...(lost && { lost: true }), branch: 'legan/wo-1-attempt-1', pushed: 'e'.repeat(40) }), endedAt: ago(5) } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Check GitHub' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Deliver again' })).toBeNull()
    await expect(within(await section(canvasElement)).getByText('legan/wo-1-attempt-1')).toBeVisible()
    if (lost) await expect(canvas.getByText(/Restore commit eeeeeee/)).toBeVisible()
    else await expect(canvas.getByRole('button', { name: 'Build again' })).toBeVisible()
  },
})

export const ClosedDuringUpdate = failedUpdate(false)
export const LostDuringUpdate = failedUpdate(true)

export const ClosedBeforeUpdate: Story = {
  ...at({ stage: 'closed', onto: { number: 128, head: HEAD }, delivery: { attempt: 'wor-1:1', state: 'delivered', pullRequest: pullRequest({ state: 'closed' }), endedAt: ago(5) } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Build again' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Update pull request' })).toBeNull()
    await expect(canvas.getByText('Closed without a merge', { selector: '.callout-title' })).toBeVisible()
  },
}

export const MergedBeforeUpdate: Story = {
  ...at({ stage: 'delivered', onto: { number: 128, head: HEAD }, delivery: { attempt: 'wor-1:1', state: 'delivered', pullRequest: pullRequest({ state: 'merged' }), endedAt: ago(5) } }),
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await expect(next.getByRole('link', { name: 'Open pull request' })).toHaveAttribute('href', `https://${REPOSITORY}/pull/128`)
    await expect(next.getByText('The last follow-up or request was not added.')).toBeVisible()
  },
}

export const OptionsClosed: Story = {
  ...at({ stage: 'accepted' }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Pull request options' })).toHaveAttribute('aria-expanded', 'false')
    await expect(canvas.getByRole('button', { name: 'Deliver' })).toBeEnabled()
  },
}

export const OptionsFilled: Story = {
  ...page('/work-order/WO-1', { setup: () => {
    setup({ stage: 'accepted' })()
    patch('workOrders', 'wor-1', { githubIssue: { repository: REPOSITORY, number: 42, url: `https://${REPOSITORY}/issues/42`, readAt: ago(10), author: 'maya', title: TITLE, text: 'We miss the reminders.', comments: [], omitted: 0, cut: false } })
  } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const button = await canvas.findByRole('button', { name: 'Pull request options' })
    button.focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(await canvas.findByRole('checkbox', { name: 'Open as a draft' }))
    await userEvent.type(canvas.getByRole('textbox', { name: 'Target branch' }), 'release/next')
    await waitFor(() => expect(canvas.getByText('Merging into release/next won’t close issue #42. Choose main to close it.')).toBeVisible())
    const reviewers = canvas.getByRole('textbox', { name: 'Reviewers' })
    await userEvent.type(reviewers, '-flag')
    await expect(canvas.getByRole('button', { name: 'Deliver' })).toBeDisabled()
    await userEvent.clear(reviewers)
    await userEvent.type(reviewers, 'maya, sam')
    await expect(canvas.getByRole('button', { name: 'Deliver' })).toBeEnabled()
  },
}

export const OptionsOldRunner: Story = {
  ...at({ stage: 'accepted', old: true }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Pull request options' }))
    await expect(await canvas.findByText('Update Legan on Studio Mac to use these options.')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Deliver' })).toBeEnabled()
  },
}

export const ReviewerRefused: Story = {
  ...at(delivered({ unasked: ['maya'], target: 'release/next', otherBranch: true, draft: true })),
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText(/couldn’t ask maya/)).toBeVisible()
    await expect(within(card).getByText('release/next')).toBeVisible()
    card.scrollIntoView({ block: 'center' })
  },
}

export const CheckAfterUpdate: Story = {
  ...at({ ...delivered({ target: 'main' }), old: true }),
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText(/Update Legan on Studio Mac to check this pull request/)).toBeVisible()
    card.scrollIntoView({ block: 'center' })
  },
}

export const CheckCommitsAndReviewers: Story = {
  ...at(delivered({ target: 'release', otherBranch: true, targetChanged: true, unconfirmed: ['maya', 'sam'] })),
  play: async ({ canvasElement }) => {
    const card = await section(canvasElement)
    await expect(within(card).getByText(/may include other commits/)).toBeVisible()
    await expect(within(card).getByText(/couldn’t confirm review requests for maya, sam/)).toBeVisible()
    card.scrollIntoView({ block: 'center' })
  },
}

export const MeasureShift: Story = {
  ...at({ stage: 'delivering', delivery: {}, run: { state: 'running' } }),
  play: async ({ canvasElement }) => {
    await section(canvasElement)
    await new Promise(done => setTimeout(done, 1500))
    let shift = 0
    new PerformanceObserver(list => { for (const entry of list.getEntries() as unknown as { value: number }[]) shift += entry.value }).observe({ type: 'layout-shift' })
    const below = () => canvasElement.querySelector('section[aria-label="Pull request"]')!
    const places = () => new Map([...canvasElement.querySelectorAll<HTMLElement>('.wo-record :is(a, button, input, textarea, [contenteditable=true])')]
      .filter(one => one.checkVisibility() && !below().contains(one))
      .map(one => [(one.getAttribute('aria-label') ?? one.textContent!).replace(/^Stage: .*/, 'Stage').replace(/^Delivering$/, 'Open pull request'), one.getBoundingClientRect()]))
    const before = places()
    patch('workDeliveries', 'dlv-1', { state: 'delivered', pullRequest: pullRequest(), endedAt: ago(0) })
    patch('workOrders', 'wor-1', { stage: 'delivered' })
    await new Promise(done => setTimeout(done, 1500))
    const after = places()
    const moved = [...before].flatMap(([name, was]) => {
      const now = after.get(name)
      if (!now) return [`[${name}] gone`]
      const [x, y] = [Math.round(now.x - was.x), Math.round(now.y - was.y)]
      return x || y ? [`[${name}] ${x},${y}`] : []
    })
    throw new Error(`SHIFT cls=${shift.toFixed(4)} moved=${moved.length} of ${before.size} :: ${moved.join(' ~ ')}`)
  },
}
