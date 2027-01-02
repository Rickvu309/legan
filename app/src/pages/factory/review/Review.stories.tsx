import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { WorkEvidence } from '../../../../../shared/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from '../api.ts'
import { DEMO_TARGET } from '../kit/fleet.ts'
import { attempt, evidence, textOnly, LONG_CRITERIA, manyFiles, PASSED, review, showReview } from './fixtures.ts'
import { storedTexts } from './standIn.ts'

export default {
  title: 'Pages/Factory review',
  id: 'pages-factory-review',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const PATH = '/work-order/WO-7/review'

async function drawn(words: string): Promise<File> {
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width: 480, height: 300 })
  const pen = canvas.getContext('2d')!
  pen.fillStyle = '#dbe7e4'
  pen.fillRect(0, 0, 480, 300)
  pen.fillStyle = '#0f5132'
  pen.fillRect(160, 180, 160, 44)
  pen.fillStyle = '#112233'
  pen.font = '24px sans-serif'
  pen.textAlign = 'center'
  pen.fillText(words, 240, 130)
  const blob = await new Promise<Blob>(done => canvas.toBlob(made => done(made!), 'image/png'))
  return new File([blob], 'here.png', { type: 'image/png' })
}
const online = () => {
  Object.assign(standIn, { reachable: true, waitMs: 0 })
  return () => void Object.assign(standIn, { reachable: true, waitMs: 0 })
}
const story = (setup: () => string) => page(PATH, { setup, beforeEach: online })

const clean = () => showReview({ attempts: [attempt(1, { evidence: textOnly() })], order: { target: DEMO_TARGET } })
const second = () => showReview({ attempts: [attempt(1, { review: 'rvw-1' }), attempt(2, { evidence: evidence({ checks: PASSED, branch: 'legan/wo-7-attempt-2' }) })], reviews: [review(1, 'changes_requested')] })
const goesOn = (since: WorkEvidence['since']) => () => showReview({
  attempts: [attempt(1, { review: 'rvw-1' }), attempt(2, { builtOn: { attempt: 1, how: 'commit' }, evidence: evidence({ checks: PASSED, branch: 'legan/wo-7-attempt-2', ...(since && { since }) }) })],
  reviews: [review(1, 'changes_requested')],
})
const worst = () => {
  const { files, patch } = manyFiles(300)
  const path = showReview({ attempts: [attempt(1, {
    title: 'Gửi email nhắc thanh toán cho mọi khách hàng doanh nghiệp và cá nhân ba ngày trước khi hóa đơn đến hạn, bằng ngôn ngữ của họ',
    criteria: LONG_CRITERIA, summary: 'Đã thêm tác vụ chạy mỗi giờ. '.repeat(14),
    evidence: evidence({ files, patch: 'text-large', patchTruncated: true, checks: [...evidence().checks, { name: 'kiem_tra_toan_ven_du_lieu_hoa_don_va_nhac_thanh_toan', command: `npm run ${'very-long-check-name-'.repeat(6)}`, status: 'timed_out', exitCode: null, durationMs: 600_000, log: 'text-gone' }] }),
  })] })
  storedTexts.put('text-large', patch)
  return path
}

const parts = async (canvasElement: HTMLElement) => {
  const c = within(canvasElement)
  const decision = within(await c.findByRole('region', { name: 'Decision' }))
  return { c, decision }
}
const row = (c: ReturnType<typeof within>, n: number) => within(c.getByRole('listitem', { name: new RegExp(`^Criterion ${n}\\.`) }))
const judge = (c: ReturnType<typeof within>, n: number, verdict: string) => userEvent.click(row(c, n).getByRole('radio', { name: verdict }))

export const Ordinary: Story = { ...story(() => showReview({ attempts: [attempt(1)] })), name: 'A failed check and one that didn’t run' }

const newerCheck = () => showReview({ attempts: [attempt(1, { evidence: textOnly({ checks: PASSED.map((check, i) => i ? check : { ...check, status: 'newer_state' as never, exitCode: null }) }) })] })

export const UnknownState: Story = {
  ...story(newerCheck),
  name: 'A check with a state this page doesn’t know stays in the list and in the count',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await expect(decision.getByRole('button', { name: 'Checks: 1 unknown state' })).toBeVisible()
    await expect(within(c.getByRole('region', { name: 'Tests and checks' })).getByText('Unknown state, 9.0 s')).toBeVisible()
  },
}

export const Worst: Story = { ...story(worst), name: 'Worst case' }

const LINES = [
  'Clients now get one email three days before an invoice is due.',
  '',
  'What changed:',
  '- The job runs every hour and claims each reminder in a new table.',
  '- Paid and void\u200B invoices are skipped.',
  '\t- An invoice paid on the same day is skipped, too.',
  '- Hai bài kiểm tra mới cho hóa đơn đã thanh toán.',
  'Lint still fails on a line that this work order didn’t touch.',
].join('\r\n')

export const SummaryOfSeveralLines: Story = {
  ...story(() => showReview({ attempts: [attempt(1, { summary: LINES })] })),
  name: 'A summary keeps its lines and still shows a hidden character',
  play: async ({ canvasElement }) => {
    const said = within(await within(canvasElement).findByRole('region', { name: 'What it did' }))
    const text = said.getByText(/^Clients now get one email/)
    await expect(text.textContent).not.toMatch(/\\x0A|\\r/)
    await expect(text.textContent!.split('\n')).toHaveLength(7)
    await expect(said.getByText('\\u200B')).toBeVisible()
    await userEvent.click(said.getByRole('button', { name: 'Show all' }))
    await waitFor(() => expect(text.scrollHeight).toBeLessThanOrEqual(text.clientHeight + 1))
  },
}

export const SummaryOfSeveralLinesDark: Story = { ...SummaryOfSeveralLines, name: 'A summary of several lines, dark', globals: { theme: 'dark' } }

export const Second: Story = { ...story(second), name: 'Second attempt' }

export const NewSince: Story = { ...story(goesOn({ patch: 'text-since', files: 2 })), name: 'What is new since attempt 1' }

export const NewSinceChosen: Story = {
  ...NewSince,
  name: 'What is new since attempt 1, chosen',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    const changed = c.getByRole('region', { name: 'Changed files' })
    const files = within(changed)
    await expect(files.getByRole('radio', { name: 'All changes' })).toBeChecked()
    await expect(await files.findByRole('heading', { name: '4 files changed' })).toBeVisible()
    await waitFor(() => expect(files.getAllByText('New changes')).toHaveLength(2))
    await userEvent.click(files.getByRole('radio', { name: 'New since attempt 1' }))
    await expect(await files.findByRole('heading', { name: '2 files changed' })).toBeVisible()
    await expect(files.getAllByRole('button', { expanded: true })).toHaveLength(2)
    await expect(changed).toHaveTextContent('Accepting takes all changes, not only these.')
    await expect(changed).not.toHaveTextContent('didn’t list this file')
    for (const mark of files.getAllByText('New changes')) await expect(mark).not.toBeVisible()
    await expect(decision.getByRole('button', { name: 'Accept' })).toBeVisible()
  },
}

export const NewSinceCut: Story = {
  ...story(goesOn({ patch: 'text-since', files: 40, cut: true })),
  name: 'What is new was too large to send in full',
  play: async ({ canvasElement }) => {
    const { c } = await parts(canvasElement)
    const files = within(c.getByRole('region', { name: 'Changed files' }))
    await expect(await files.findByRole('heading', { name: '4 files changed' })).toBeVisible()
    await userEvent.click(files.getByRole('radio', { name: 'New since attempt 1' }))
    const notice = await files.findByText('The changes were too large to send in full. 2 of 40 files are shown here, the last one maybe not in full. The rest is on Studio Mac, in legan/wo-7-attempt-2.')
    await expect(notice).toBeVisible()
    await userEvent.click(files.getByRole('radio', { name: 'All changes' }))
    await expect(files.queryByText('New changes')).toBeNull()
    await userEvent.click(files.getByRole('radio', { name: 'New since attempt 1' }))
    await expect(await files.findByText('The diff was cut after this, so this file’s change may go on.')).toBeVisible()
  },
}

export const NoResult: Story = { ...story(() => showReview({ attempts: [attempt(1, { evidence: null, summary: null })] })), name: 'No result came back' }

const noChecks = (checks: { name: string; command: string; online?: boolean }[]) => story(() => {
  const path = showReview({ attempts: [attempt(1, { evidence: evidence({ checks: [] }) })] })
  update({ computers: [{ id: 'm1', name: 'Studio Mac', os: 'macOS 15.5', status: 'online', lastSeenAt: null, runnerVersion: '0.3.0', updateAvailable: false, agents: [], repos: [{ key: 'github.com/kestrel/client-portal', name: 'client-portal', defaultBranch: 'main', host: 'github', checks }], proxy: null, commands: true }] })
  return path
})

export const NoChecks: Story = {
  ...noChecks([]),
  name: 'No checks in the repository',
  play: async ({ canvasElement }) => {
    const { c } = await parts(canvasElement)
    const checks = within(c.getByRole('region', { name: 'Tests and checks' }))
    await expect(checks.getByText('No check ran in this build.')).toBeVisible()
    await expect(checks.getByText(/^Add a check on Studio Mac\. The next build there runs it\. Legan takes the install command from your lockfile/)).toBeVisible()
  },
}

export const CheckAddedLater: Story = {
  ...noChecks([{ name: 'Tests', command: 'npm test' }]),
  name: 'No check ran, and the computer has one now',
  play: async ({ canvasElement }) => {
    const { c } = await parts(canvasElement)
    const checks = within(c.getByRole('region', { name: 'Tests and checks' }))
    await expect(checks.getByText('No check ran in this build.')).toBeVisible()
    await expect(checks.getByText('Studio Mac has a check for this repository now. The next build there runs it.')).toBeVisible()
    await expect(checks.queryByText(/Add a check/)).toBeNull()
  },
}

export const OnlineCheckAddedLater: Story = {
  ...noChecks([{ name: 'End to end', command: 'npm run e2e', online: true }]),
  name: 'No check ran, and the one the computer has now waits for a person',
  play: async ({ canvasElement }) => {
    const { c } = await parts(canvasElement)
    const checks = within(c.getByRole('region', { name: 'Tests and checks' }))
    await expect(checks.getByText('Studio Mac has a check for this repository now.')).toBeVisible()
  },
}

const SANDBOX = 'This computer can edit but can’t run your checks. The safety sandbox needs bubblewrap and socat, and this computer doesn’t have both. Run ~/.legan/bin/legan status on it to see how to fix that.'

export const NothingRan: Story = {
  ...story(() => {
    const path = showReview({ attempts: [attempt(1, { evidence: evidence({ checks: PASSED.slice(0, 2).map(item => ({ ...item, status: 'not_run', exitCode: null, durationMs: null, reason: SANDBOX })) }) })] })
    update({ computers: [{ id: 'm1', name: 'Studio Mac', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: null, runnerVersion: '0.3.0', updateAvailable: false, agents: [], repos: [], proxy: null, commands: false }] })
    return path
  }),
  name: 'No check could run on that computer',
  play: async ({ canvasElement }) => {
    const { c } = await parts(canvasElement)
    const checks = within(c.getByRole('region', { name: 'Tests and checks' }))
    await expect(checks.getByRole('link', { name: 'Open Studio Mac in Settings' })).toHaveAttribute('href', expect.stringMatching(/\/factory\/invoices\/settings\/computers\/m1\?at=repository/))
  },
}

export const RequestedMessage: Story = {
  ...story(clean),
  name: 'The message stays off the next button',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await judge(c, 1, 'Not met')
    await userEvent.click(decision.getByRole('button', { name: /^Request changes/ }))
    await userEvent.type(await decision.findByRole('textbox', { name: 'What should change?' }), 'Send it once.')
    await userEvent.click(decision.getByRole('button', { name: 'Send only' }))
    const next = await decision.findByRole('button', { name: 'Go to build attempt 2' })
    const message = (await screen.findByText('Changes requested on attempt 1')).closest('.toast')!
    await waitFor(() => expect(message.getBoundingClientRect().bottom, 'the message ends above the decision').toBeLessThanOrEqual(next.closest('.fac-rv-bar')!.getBoundingClientRect().top))
  },
}

const LONG_COMMAND = 'npm run test:all -- --reporter=dot --workspace=client-portal --shard=1/4 --retries=2 --timeout=60000'

export const LongCheck: Story = {
  ...story(() => showReview({ attempts: [attempt(1, { evidence: evidence({ checks: [{ name: `${LONG_COMMAND.slice(0, 79)}…`, command: LONG_COMMAND, status: 'failed', exitCode: 1, durationMs: 4_000, log: null }] }) })] })),
  name: 'A long command shows once',
  play: async ({ canvasElement }) => {
    const { c } = await parts(canvasElement)
    const checks = c.getByRole('region', { name: 'Tests and checks' })
    await expect(checks.textContent!.split('npm run test:all')).toHaveLength(2)
    await expect(within(checks).getByText(LONG_COMMAND)).toBeVisible()
  },
}

export const Key: Story = {
  ...story(() => showReview({ attempts: [attempt(1, { evidence: textOnly({ redacted: true }) })] })),
  name: 'The changes hold what looks like a key',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await expect(within(c.getByLabelText('Changed files')).getByText('These changes contain what looks like a key')).toBeInTheDocument()
    await expect(decision.getByText('These changes contain what looks like a key')).toBeVisible()
    for (const n of [1, 2, 3, 4]) await judge(c, n, 'Met')
    await userEvent.click(decision.getByRole('button', { name: 'Accept' }))
    await expect(within(await decision.findByRole('list', { name: 'Accept with this not proved?' })).getAllByRole('listitem')[0]).toHaveTextContent(/looks like a key/)
    await userEvent.click(decision.getByRole('button', { name: 'Back' }))
    await userEvent.click(decision.getByRole('button', { name: 'Request changes' }))
    await expect(await decision.findByRole('textbox', { name: 'What should change?' })).toHaveValue('These changes contain what looks like a key. Remove it, and read it from the environment instead.')
  },
}

export const PassedButChanged: Story = {
  ...story(() => showReview({ attempts: [attempt(1, { evidence: textOnly({ checks: PASSED.map((item, i) => i ? item : { ...item, reason: 'The agent changed scripts/types.sh, which this check runs.' }) }) })] })),
  name: 'A passed check whose script the agent changed',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    const open = within(c.getByRole('region', { name: 'Tests and checks' }))
    await expect(open.getByRole('button', { name: /^Types/ })).toHaveAttribute('aria-expanded', 'false')
    await expect(open.getByText('The agent changed scripts/types.sh, which this check runs.')).toBeVisible()
    await expect(c.getByRole('button', { name: /^3 checks passed/ })).toBeInTheDocument()
    for (const n of [1, 2, 3, 4]) await judge(c, n, 'Met')
    await userEvent.click(decision.getByRole('button', { name: 'Accept' }))
    await expect(within(await decision.findByRole('list', { name: 'Accept with this not proved?' })).getByText(/^Types passed, but this needs a look/)).toBeVisible()
    await expect(getState().workReviews).toEqual([])
  },
}

export const ChangesNotLoaded: Story = {
  ...story(() => {
    const path = clean()
    storedTexts.put('text-only', null)
    return path
  }),
  name: 'Changes that didn’t load are not accepted silently',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await waitFor(() => expect(c.getByText('The changes didn’t load.')).toBeInTheDocument())
    for (const n of [1, 2, 3, 4]) await judge(c, n, 'Met')
    await userEvent.click(decision.getByRole('button', { name: 'Accept' }))
    await expect(within(await decision.findByRole('list', { name: 'Accept with this not proved?' })).getByText('You can’t see all the changes here.')).toBeVisible()
  },
}

const inside = (inner: Element, outer: Element) => {
  const [a, b] = [inner.getBoundingClientRect(), outer.getBoundingClientRect()]
  return a.left >= b.left - 1 && a.right <= b.right + 1
}

export const SecondAt320: Story = {
  ...inFrame('pages-factory-review--second', 320, 'A second attempt on a small phone'),
  name: 'Second attempt at 320',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-review--second', found => found.querySelector('.fac-rv-switch'))
    const c = within(doc.body)
    for (const group of c.getAllByRole('radiogroup', { name: /^Verdict on criterion/ })) {
      await expect(inside(group, group.closest('li')!)).toBe(true)
      const last = within(group).getByText('Unclear')
      await expect(inside(last, group)).toBe(true)
      await expect(last.scrollWidth, 'no verdict is cut').toBeLessThanOrEqual(last.clientWidth)
    }
    await expect(c.getByRole('radio', { name: 'Criteria' })).toBeVisible()
    const order = c.getByRole('link', { name: 'WO-7' })
    await expect(order.scrollWidth, 'the work order’s key is whole').toBeLessThanOrEqual(order.clientWidth)
  },
}

export const NewSinceAt320: Story = {
  ...inFrame('pages-factory-review--new-since', 320, 'What is new since attempt 1 on a small phone'),
  name: 'What is new since attempt 1, at 320',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-review--new-since', found => found.querySelector('.fac-rv-switch'))
    const c = within(doc.body)
    await userEvent.click(c.getByRole('radio', { name: 'Files' }))
    await waitFor(() => expect(c.getByRole('radiogroup', { name: 'Changes shown' })).toBeVisible())
    const group = c.getByRole('radiogroup', { name: 'Changes shown' })
    await expect(inside(group, doc.body)).toBe(true)
    for (const choice of within(group).getAllByRole('radio')) await expect(choice.scrollWidth, 'no choice is cut').toBeLessThanOrEqual(choice.clientWidth)
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(320)
  },
}

export const At390: Story = {
  ...inFrame('pages-factory-review--ordinary', 390, 'A review on a phone'),
  name: 'Ordinary at 390',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-review--ordinary', found => found.querySelector('.fac-rv-switch'))
    const c = within(doc.body)
    await expect(c.getByRole('region', { name: 'Decision' })).toBeVisible()
    await userEvent.click(c.getByRole('radio', { name: 'Files' }))
    await waitFor(() => expect(c.getByRole('region', { name: 'Changed files' })).toBeVisible())
    await expect(c.getByRole('button', { name: 'Accept' })).toBeVisible()
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(390)
  },
}

export const WorstAt390: Story = {
  ...inFrame('pages-factory-review--worst', 390, 'The worst case on a phone'),
  name: 'Worst case at 390',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-review--worst', found => found.querySelector('.fac-rv-switch'))
    await expect(doc.documentElement.scrollWidth, 'the page never scrolls sideways').toBeLessThanOrEqual(390)
  },
}

export const ChangeWithPicture: Story = {
  ...story(clean),
  name: 'A change request with a picture',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await userEvent.click(decision.getByRole('button', { name: /^Request changes/ }))
    await userEvent.type(await decision.findByRole('textbox', { name: 'What should change?' }), 'Make this button bigger.')
    await userEvent.upload(decision.getByLabelText('Pictures for the change request'), await drawn('Make this button bigger'))
    await expect(await decision.findByRole('button', { name: 'Open picture: here.png' })).toBeVisible()
    await expect(decision.getByText('The agent gets them with your note. They don’t go on the pull request.')).toBeVisible()
    await userEvent.click(decision.getByRole('button', { name: 'Send only' }))
    await waitFor(() => expect(getState().workReviews?.at(-1)?.pictures?.length).toBe(1))
    await waitFor(() => expect(c.getAllByRole('button', { name: 'Open picture: Picture' })[0]).toBeVisible())
  },
}

export const Accept: Story = {
  ...story(clean),
  name: 'Everything proved is accepted at once',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await expect(decision.getByRole('button', { name: /^Accept/ })).toBeVisible()
    await waitFor(() => expect(decision.queryByText('Not all changes are shown')).toBeNull())
    for (const n of [1, 2, 3, 4]) await judge(c, n, 'Met')
    await expect(decision.getByText('All 4 criteria met')).toBeVisible()
    await userEvent.click(decision.getByRole('button', { name: /^Accept/ }))
    await waitFor(() => expect(getState().workReviews?.at(-1)?.unproved).toEqual([]))
    await expect(getState().workOrders?.find(item => item.key === 'WO-7')?.stage).toBe('accepted')
  },
}

export const AcceptAnyway: Story = {
  ...story(() => showReview({ attempts: [attempt(1)] })),
  name: 'Accepting says what was not proved',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await judge(c, 1, 'Met')
    await userEvent.click(decision.getByRole('button', { name: /^Accept/ }))
    await expect(getState().workReviews, 'the first press only asks').toEqual([])
    const listed = await decision.findByRole('list', { name: 'Accept with this not proved?' })
    await expect(within(listed).getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Lint failed.', 'End to end wasn’t run. Studio Mac can’t start its sandbox.', 'A changed file has no text to show: app/public/mail-logo.png.',
      ...[2, 3, 4].map(n => `Not judged, criterion ${n}: ${getState().workAttempts?.[0]?.criteria[n - 1]?.text}`),
    ])
    await userEvent.click(decision.getByRole('button', { name: /^Accept anyway/ }))
    await waitFor(() => expect(getState().workReviews?.at(-1)?.unproved.length).toBe(6))
  },
}

export const Keys: Story = {
  ...story(clean),
  name: 'By keyboard only',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await userEvent.keyboard('j2')
    await expect(row(c, 1).getByRole('radio', { name: 'Not met' })).toBeChecked()
    await userEvent.keyboard('m')
    await waitFor(() => expect(row(c, 1).getByRole('textbox')).toHaveFocus())
    await userEvent.keyboard('Gửi hai lần.{Escape}j1')
    await expect(row(c, 2).getByRole('radio', { name: 'Met' })).toBeChecked()
    const ask = within(decision.getByRole('button', { name: /^Request changes/ }))
    await expect(ask.getByText('Enter')).toBeVisible()
    await expect(ask.getByText(/^(Ctrl|⌘)$/)).toBeVisible()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    const note = await decision.findByRole('textbox', { name: 'What should change?' })
    await waitFor(() => expect(note).toHaveFocus())
    await userEvent.keyboard('Chỉ gửi một lần.')
    const body = canvasElement.querySelector<HTMLElement>('.fac-rv-body')!
    const root = within(canvasElement).getByRole('region', { name: 'Decision' }).closest('.fac-rv-root')
    body.style.width = '390px'
    await waitFor(() => expect(root).toHaveAttribute('data-side', 'judge'))
    await expect(note).toHaveFocus()
    await expect(note).toHaveValue('Chỉ gửi một lần.')
    body.style.removeProperty('width')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(getState().workReviews?.at(-1)?.note).toBe('Chỉ gửi một lần.'))
    await expect(getState().workReviews?.at(-1)?.criteria).toEqual([{ id: 'c1', verdict: 'unmet', note: 'Gửi hai lần.' }, { id: 'c2', verdict: 'met' }])
  },
}

export const UnclearIsSentToo: Story = {
  ...story(clean),
  name: 'The step says that criteria marked unclear go to the agent too',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await judge(c, 1, 'Not met')
    await judge(c, 2, 'Unclear')
    await userEvent.click(decision.getByRole('button', { name: /^Request changes/ }))
    await expect(await decision.findByText('The agent also gets the 2 criteria you marked not met or unclear. The pull request says all of it too.')).toBeVisible()
  },
}

const built = () => getState().workAttempts?.filter(one => one.order === getState().workOrders?.find(order => order.key === 'WO-7')?.id).map(one => one.n)

const askFor = async (canvasElement: HTMLElement) => {
  const { decision } = await parts(canvasElement)
  await userEvent.click(decision.getByRole('button', { name: /^Request changes/ }))
  await userEvent.type(await decision.findByRole('textbox', { name: 'What should change?' }), 'Make the button bigger.')
  return decision
}

export const SendAndBuild: Story = {
  ...story(clean),
  name: 'From a change request to the next running build in two presses',
  play: async ({ canvasElement }) => {
    const decision = await askFor(canvasElement)
    await expect(await decision.findByRole('button', { name: /^Send and build/ })).toBeEnabled()
    await expect(decision.getByRole('button', { name: 'Send only' })).toBeEnabled()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(built()).toEqual([1, 2]))
    await expect(getState().workReviews).toHaveLength(1)
  },
}

export const SendWithoutBuilding: Story = {
  ...story(clean),
  name: 'Send only keeps the next build for later',
  play: async ({ canvasElement }) => {
    const decision = await askFor(canvasElement)
    await userEvent.click(await decision.findByRole('button', { name: 'Send only' }))
    await expect(await decision.findByRole('button', { name: 'Go to build attempt 2' })).toBeVisible()
    await expect(built()).toEqual([1])
  },
}

export const ComputerGone: Story = {
  ...story(() => {
    const path = clean()
    update(s => ({ computer: { ...s.computer, status: 'not_connected' as const } }))
    return path
  }),
  name: 'The chosen computer is gone, so the request is only sent and the page says why',
  play: async ({ canvasElement }) => {
    const decision = await askFor(canvasElement)
    await expect(await decision.findByText(/was removed from Legan/)).toBeVisible()
    await expect(decision.queryByRole('button', { name: /^Send and build/ })).toBeNull()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(await decision.findByRole('button', { name: 'Go to build attempt 2' })).toBeVisible()
    await expect(built()).toEqual([1])
  },
}

export const Offline: Story = {
  ...story(clean),
  name: 'A note survives when Legan can’t be reached',
  play: async ({ canvasElement }) => {
    const { decision } = await parts(canvasElement)
    standIn.reachable = false
    await userEvent.click(decision.getByRole('button', { name: 'Request changes' }))
    await userEvent.type(await decision.findByRole('textbox', { name: 'What should change?' }), 'Send it once.')
    await userEvent.click(decision.getByRole('button', { name: 'Send only' }))
    await expect(await decision.findByText(/Your review wasn’t saved/)).toBeVisible()
    await expect(decision.getByRole('textbox', { name: 'What should change?' })).toHaveValue('Send it once.')
    await expect(Object.values(getState().composerDrafts).join()).toContain('Send it once.')
    standIn.reachable = true
    await userEvent.click(decision.getByRole('button', { name: 'Send only' }))
    await waitFor(() => expect(getState().workReviews?.length).toBe(1))
    await expect(Object.values(getState().composerDrafts).join()).not.toContain('Send it once.')
  },
}

const askToAccept = async (canvasElement: HTMLElement) => {
  const { c, decision } = await parts(canvasElement)
  await userEvent.click(await decision.findByRole('button', { name: 'Decide again' }))
  for (const n of [1, 2, 3, 4]) await judge(c, n, 'Met')
  await userEvent.click(decision.getByRole('button', { name: /^Accept/ }))
  await expect(getState().workOrders?.find(item => item.key === 'WO-7')?.stage, 'the first press only asks').toBe('failed')
  await expect(await decision.findByText('Accepting attempt 1 stops attempt 2, even if the computer reconnects.')).toBeVisible()
  return decision
}

export const EarlierWhileLost: Story = {
  ...story(() => `${showReview({
    attempts: [attempt(1, { evidence: textOnly(), review: 'rvw-1' }), attempt(2, { state: 'lost', evidence: null, summary: null })], reviews: [review(1, 'changes_requested')], order: { stage: 'failed' },
  })}?attempt=1`),
  name: 'The last finished attempt can be accepted, and says what that stops',
  play: async ({ canvasElement }) => {
    const decision = await askToAccept(canvasElement)
    await userEvent.click(decision.getByRole('button', { name: /^Accept/ }))
    await waitFor(() => expect(getState().workOrders?.find(item => item.key === 'WO-7')).toMatchObject({ stage: 'accepted', acceptedAttempt: getState().workAttempts?.[0]?.id }))
  },
}

export const AskedToAccept: Story = {
  ...EarlierWhileLost,
  name: 'The question before an earlier attempt is accepted',
  play: async ({ canvasElement }) => {
    const decision = await askToAccept(canvasElement)
    await expect(decision.getByRole('heading', { name: 'Accept attempt 1?' })).toBeVisible()
    await expect(decision.getByRole('button', { name: 'Back' })).toBeVisible()
  },
}

export const LostWithText: Story = {
  ...EarlierWhileLost,
  name: 'With new text, one question says what is dropped and what stops',
  play: async ({ canvasElement }) => {
    const first = await parts(canvasElement)
    await userEvent.click(await first.decision.findByRole('button', { name: 'Decide again' }))
    const { c, decision, spec } = await openChange(canvasElement)
    await userEvent.type(await spec.findByRole('textbox', { name: /^Why/ }), 'Skip invoices paid this morning.')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await decision.findByRole('button', { name: 'Back' }))
    for (const n of [1, 2, 3, 4]) await judge(c, n, 'Met')
    await userEvent.click(decision.getByRole('button', { name: /^Accept/ }))
    await userEvent.click(await decision.findByRole('button', { name: /^Accept attempt 1/ }))
    const asked = within(await screen.findByRole('dialog', { name: 'Accept without your new text?' }))
    await waitFor(() => expect(asked.getByText(/Accepting drops it\. Accepting attempt 1 stops attempt 2, even if the computer reconnects\.$/)).toBeVisible())
    await expect(getState().workOrders?.find(item => item.key === 'WO-7')?.stage, 'nothing is accepted before the answer').toBe('failed')
  },
}

export const LastFinishedOnTheOrder: Story = {
  ...page('/work-order/WO-7', { beforeEach: online, setup: () => {
    showReview({ attempts: [attempt(1, { evidence: textOnly(), review: 'rvw-1' }), attempt(2, { state: 'failed', evidence: null, summary: null })], reviews: [review(1, 'changes_requested')], order: { stage: 'failed' } })
    return '/work-order/WO-7'
  } }),
  name: 'After a failed build the work order offers the last finished attempt beside Build again',
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await expect(next.getByRole('button', { name: 'Build again' })).toBeVisible()
    await expect(next.getByText('Attempt 1 was the last to finish. You can still accept it.')).toBeVisible()
    await expect(next.getByRole('link', { name: 'Review attempt 1' })).toHaveAttribute('href', expect.stringContaining('/work-order/WO-7/review?attempt=1'))
  },
}

export const AcceptedThenBuiltAgain: Story = {
  ...story(() => `${showReview({
    attempts: [attempt(1, { evidence: textOnly(), review: 'rvw-1' }), attempt(2, { state: 'failed', evidence: null, summary: null })], reviews: [review(1, 'accepted')], order: { stage: 'failed' },
  })}?attempt=1`),
  name: 'An acceptance that a later build replaced can be decided again',
  play: async ({ canvasElement }) => {
    const { decision } = await parts(canvasElement)
    await expect(await decision.findByText(/^You accepted this attempt before it was built again,/)).toBeVisible()
    await userEvent.click(decision.getByRole('button', { name: 'Decide again' }))
    await expect(decision.queryByRole('textbox', { name: 'What should change?' }), 'it starts at the marks').toBeNull()
    await userEvent.click(await decision.findByRole('button', { name: /^Accept/ }))
    await waitFor(() => expect(getState().workOrders?.find(item => item.key === 'WO-7')?.acceptedAttempt).toBe(getState().workAttempts?.[0]?.id))
  },
}

export const ChangedMind: Story = {
  ...story(clean),
  name: 'A changed requirement is accepted, approved and used',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await userEvent.click(decision.getByRole('button', { name: 'Request changes' }))
    await userEvent.click(await decision.findByRole('button', { name: 'Keep a lesson' }))
    await userEvent.type(decision.getByRole('textbox', { name: /^Lesson/ }), 'Check the filing status before every email.')
    await userEvent.click(decision.getByRole('button', { name: 'Change the requirement or blueprint' }))
    const spec = within(await c.findByRole('region', { name: 'Change REQ-1' }))
    await userEvent.type(await spec.findByRole('textbox', { name: /^Why/ }), 'Clients who paid still got it.')
    await userEvent.type(await spec.findByPlaceholderText('Add a criterion…'), 'Nobody is reminded after they pay.')
    await userEvent.click(spec.getByRole('button', { name: 'Add to the review' }))
    await userEvent.click(await decision.findByRole('button', { name: /^Request changes/ }))
    const follow = within(await c.findByRole('region', { name: 'From this review' }))
    await userEvent.click(await follow.findByRole('button', { name: 'See changes' }))
    const compared = within(await screen.findByRole('dialog'))
    await waitFor(() => expect(compared.getByText('Nobody is reminded after they pay.')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(follow.getByRole('button', { name: 'Accept change' }))
    const order = () => getState().workOrders?.find(item => item.key === 'WO-7')
    await userEvent.click(await follow.findByRole('button', { name: 'Approve BP-1 (revision 3)' }))
    await expect(order()?.pins?.blueprint.revision, 'the work order waits for its own step').toBe(2)
    await userEvent.click(await follow.findByRole('button', { name: 'Use it in WO-7' }))
    await waitFor(() => expect(order()?.pins).toMatchObject({ blueprint: { revision: 3 }, requirements: [{ revision: 3 }] }))
    await expect(order()?.criteria.at(-1)?.text).toBe('Nobody is reminded after they pay.')
    await expect(getState().workAttempts?.[0]?.pins.blueprint.revision, 'the reviewed attempt keeps its own').toBe(2)
    await userEvent.click(follow.getByRole('button', { name: 'Keep' }))
    await expect(await follow.findByText('Lesson kept')).toBeVisible()
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

const openChange = async (canvasElement: HTMLElement) => {
  const { c, decision } = await parts(canvasElement)
  await userEvent.click(decision.getByRole('button', { name: /^Request changes/ }))
  await userEvent.click(await decision.findByRole('button', { name: 'Change the requirement or blueprint' }))
  return { c, decision, spec: within(await c.findByRole('region', { name: 'Change REQ-1' })) }
}

export const ChangeIsKept: Story = {
  ...story(clean),
  name: 'New text is kept when the editor closes',
  play: async ({ canvasElement }) => {
    const { c, decision, spec } = await openChange(canvasElement)
    await userEvent.type(await spec.findByRole('textbox', { name: /^Why/ }), 'Clients who paid still got it.')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.queryByRole('region', { name: 'Change REQ-1' })).toBeNull())
    await expect(await decision.findByText('New text for REQ-1, not added yet')).toBeVisible()
    await expect(decision.getByText('Add your new text to the review first, or remove it.')).toBeVisible()
    await userEvent.click(decision.getByRole('button', { name: /^Edit/ }))
    const again = within(await c.findByRole('region', { name: 'Change REQ-1' }))
    const why = await again.findByRole('textbox', { name: /^Why/ })
    await expect(why).toHaveValue('Clients who paid still got it.')
    await waitFor(() => expect(why).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.queryByRole('region', { name: 'Change REQ-1' })).toBeNull())
    await expect(decision.getByText('New text for REQ-1, not added yet')).toBeVisible()
  },
}

export const CodeInAChange: Story = {
  ...story(clean),
  name: 'Escape leaves a code block in the new text, and a second Escape closes the editor',
  play: async ({ canvasElement }) => {
    const { c, spec } = await openChange(canvasElement)
    await spec.findByRole('textbox', { name: /^Why/ })
    const line = (await c.findByRole('region', { name: 'Change REQ-1' })).querySelector<HTMLElement>('.fac-body .ws-b')!
    line.focus()
    getSelection()!.selectAllChildren(line)
    getSelection()!.collapseToEnd()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('```')
    const code = await spec.findByRole('textbox', { name: 'Code' })
    await waitFor(() => expect(code).toHaveFocus())
    await userEvent.keyboard('pay{Escape}')
    await expect(code).not.toHaveFocus()
    await expect(c.getByRole('region', { name: 'Change REQ-1' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.queryByRole('region', { name: 'Change REQ-1' })).toBeNull())
  },
}

export const OneNewText: Story = {
  ...story(clean),
  name: 'A second new text says it takes the first one’s place',
  play: async ({ canvasElement }) => {
    const { c, spec } = await openChange(canvasElement)
    await userEvent.type(await spec.findByRole('textbox', { name: /^Why/ }), 'Clients who paid still got it.')
    await userEvent.click(spec.getByRole('radio', { name: /^BP-1/ }))
    const other = within(await c.findByRole('region', { name: 'Change BP-1' }))
    await expect(await other.findByText('This review holds your new text for REQ-1')).toBeVisible()
    await expect(other.queryByRole('textbox', { name: /^Why/ })).toBeNull()
    await userEvent.click(other.getByRole('button', { name: 'Back to REQ-1' }))
    const back = within(await c.findByRole('region', { name: 'Change REQ-1' }))
    await expect(await back.findByRole('textbox', { name: /^Why/ })).toHaveValue('Clients who paid still got it.')
  },
}

export const Accepted: Story = {
  ...story(() => showReview({
    attempts: [attempt(1, { review: 'rvw-1' }), attempt(2, { review: 'rvw-2' })],
    reviews: [review(1, 'changes_requested'), review(2, 'accepted', { note: 'Lint is fixed in the next work order.', unproved: [{ kind: 'check', name: 'Lint', status: 'failed' }, { kind: 'check', name: 'End to end', status: 'not_run', reason: 'Studio Mac can’t start its sandbox.' }] })],
  })),
  name: 'Accepted without proof, with history',
  play: async ({ canvasElement }) => {
    const { c, decision } = await parts(canvasElement)
    await expect(decision.getByRole('heading', { name: 'Not proved' })).toBeVisible()
    await expect(within(c.getByRole('region', { name: 'Earlier reviews' })).getByText('What changed in attempt 2')).toBeInTheDocument()
    await userEvent.click(decision.getByRole('button', { name: 'Request changes' }))
    await expect(await decision.findByRole('textbox', { name: 'What should change?' })).toBeVisible()
  },
}

export const Replaced: Story = {
  ...page('/work-order/WO-7/review', {
    beforeEach: online,
    setup: () => `${showReview({
      attempts: [attempt(1, { evidence: textOnly(), review: 'rvw-1' }), attempt(2, { state: 'failed', evidence: null, summary: null })], reviews: [review(1, 'accepted')], order: { stage: 'failed' },
    })}?attempt=1`,
  }),
  name: 'An acceptance that a later build replaced, the page of the next story',
}

export const ReplacedNarrow: Story = {
  ...inFrame('pages-factory-review--replaced', 360, 'Review at 360 px'),
  name: 'When you accepted an attempt can be read whole at 360 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-review--replaced', found => found.querySelector('.fac-rv-decided-head b'))
    const bar = doc.querySelector('.fac-rv-bar')!
    const said = bar.querySelector('.fac-rv-decided-head b')!
    await expect(said).toHaveTextContent(/^You accepted this attempt before it was built again, .*\d/)
    await expect(said.getBoundingClientRect().right).toBeLessThanOrEqual(bar.getBoundingClientRect().right)
    await expect(bar.scrollWidth, 'the bar doesn’t scroll sideways').toBeLessThanOrEqual(bar.clientWidth)
  },
}

export const LongChangeReason: Story = {
  ...story(clean),
  name: 'The full reason fits beside the review buttons',
  play: async ({ canvasElement }) => {
    const { decision, spec } = await openChange(canvasElement)
    const reason = 'Khách hàng đã thanh toán nhưng vẫn nhận được thư nhắc vì hệ thống chưa cập nhật trạng thái hóa đơn.'
    await userEvent.type(await spec.findByRole('textbox', { name: /^Why/ }), reason)
    await userEvent.type(await spec.findByPlaceholderText('Add a criterion…'), 'Nobody is reminded after they pay.')
    await userEvent.click(spec.getByRole('button', { name: 'Add to the review' }))
    const text = await decision.findByText(reason)
    const edit = decision.getByRole('button', { name: 'Edit' })
    const remove = decision.getByRole('button', { name: 'Remove the change to REQ-1' })
    await expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth)
    await expect(text.scrollHeight).toBeLessThanOrEqual(text.clientHeight)
    await expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(edit.getBoundingClientRect().left)
    await expect(edit.getBoundingClientRect().right).toBeLessThanOrEqual(remove.getBoundingClientRect().left)
    await expect(remove.getBoundingClientRect().right).toBeLessThanOrEqual(canvasElement.clientWidth)
  },
}

function resolutionStory(empty: boolean, missing = false): Story {
  return {
    ...story(() => {
      const resolution = { versions: 'versions', sides: [empty ? 'target' as const : 'both' as const], empty, target: 'main' }
      const route = showReview({ attempts: [attempt(1, { onto: { number: 128, head: 'b'.repeat(40), resolve: true, target: 'main' }, evidence: evidence({ conflicts: ['server/schedule.ts'], resolution, checks: PASSED, files: empty ? [] : [{ path: 'server/schedule.ts', change: 'modified', added: 1, removed: 1 }], patch: 'resolution-patch' }) })] })
      const target = 'schedule(reminder, zone)'
      const result = empty ? target : 'schedule(reminder, delay, zone)'
      storedTexts.put('versions', missing ? null : JSON.stringify([{ pull: 'schedule(reminder, delay)', target, result }]))
      storedTexts.put('resolution-patch', empty ? '' : `diff --git a/server/schedule.ts b/server/schedule.ts
--- a/server/schedule.ts
+++ b/server/schedule.ts
@@ -1 +1 @@
-${target}
+${result}
`)
      return route
    }),
    play: async ({ canvasElement }) => {
      const { c } = await parts(canvasElement)
      if (missing) await waitFor(() => expect(c.getByText('The review is incomplete. The conflict versions couldn’t be loaded.')).toBeVisible())
      if (empty) await waitFor(() => expect(c.getByText('The pull request would change nothing')).toBeVisible())
      await userEvent.click(await c.findByRole('button', { name: 'Compare the versions' }))
      await waitFor(() => expect(c.getByText('Files that had conflicts')).toBeVisible())
      if (missing) {
        await waitFor(() => expect(c.getByText(/Couldn’t read the versions/)).toBeVisible())
        return
      }
      await userEvent.click(await c.findByRole('button', { name: 'server/schedule.ts' }))
      await waitFor(() => expect(c.getByText('schedule(reminder, delay)')).toBeVisible())
      await waitFor(() => expect(c.getByText(empty ? /The result keeps main/ : 'schedule(reminder, delay, zone)', { selector: empty ? 'p' : 'pre' })).toBeVisible())
    },
  }
}

export const ResolvedConflicts: Story = resolutionStory(false)
export const KeepsMain: Story = resolutionStory(true)
export const MissingVersions: Story = resolutionStory(false, true)
