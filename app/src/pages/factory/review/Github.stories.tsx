import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { PullFeedback } from '../../../../../shared/index.ts'
import { update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { githubDemo } from '../api.ts'
import { at, attempt, review, showReview } from './fixtures.ts'
import { reviewPath } from './paths.ts'

export default {
  title: 'Pages/GitHub feedback',
  id: 'pages-github-feedback',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
const head = 'a'.repeat(40)
const url = 'https://github.com/kestrel/client-portal/pull/7'
const feedback: PullFeedback = {
  number: 7, head, readAt: at('03:15'),
  comments: [
    { id: '1', author: 'ada', role: 'member', kind: 'line', path: 'server/jobs/invoiceReminders.ts', line: 12, text: 'Skip paid invoices before claiming the reminder.', at: at('02:45'), url: url + '#discussion_r1' },
    { id: '2', author: 'review-bot', role: 'other', bot: true, kind: 'line', outdated: true, text: 'Consider a unique index on invoice_id.', at: at('02:47'), url: url + '#discussion_r2' },
  ],
  checks: [{ name: 'Invoices', step: 'Run tests', log: 'Expected 0 reminders, received 1.\nPaid invoices should be skipped.', cut: true, url: url + '/checks' }],
}

const full: PullFeedback = {
  ...feedback,
  comments: Array.from({ length: 40 }, (_, i) => ({ ...feedback.comments[0]!, id: String(i + 1), author: `reviewer-${i + 1}`, line: i + 1, text: 'Keep paid invoices out of the reminder list. '.repeat(8) })),
  checks: Array.from({ length: 10 }, (_, i) => ({ ...feedback.checks[0]!, name: `Invoices ${i + 1}`, log: 'Expected 0 reminders, received 1.\n'.repeat(50) })),
}

const story = (state: string, ask: 'changes' | 'github' = 'changes') => page(reviewPath('WO-7', 1, ask), {
  beforeEach: () => {
    const before = githubDemo.read
    githubDemo.read = state === 'refused' ? { problem: 'Sign in to GitHub on Studio Mac and try again.' } : state === 'reading' ? { waiting: 'Reading GitHub on Studio Mac…' } : { feedback: state === 'full' ? full : state === 'partial' ? { ...feedback, unread: ['checks'], more: { comments: 4 }, checks: [{ name: 'Build', why: 'expired' }] } : feedback }
    return () => { githubDemo.read = before }
  },
  setup: () => {
    const first = attempt(1, { review: 'rvw-1' })
    if (state === 'given') return showReview({ attempts: [first, attempt(2, { github: [{ review: 'rvw-1', count: 3, left: 1 }] })], reviews: [review(1, 'changes_requested', { githubCount: 4 })] })
    showReview({ attempts: [first], reviews: [review(1, 'accepted')], order: { stage: 'delivered', latestDelivery: 'd1' } })
    const branch = 'legan/reminders'
    update(() => ({
      computers: [{ id: 'm1', name: 'Studio Mac', os: 'macOS', status: 'online', lastSeenAt: at('03:14'), agents: [], runnerVersion: '9.0.0', ...(state !== 'old' && { readsGithub: true }), updateAvailable: state === 'old' }],
      workDeliveries: [{ id: 'd1', order: first.order, attempt: first.id, n: 1, run: 'delivery', state: 'delivered', repository: first.repository, branch, head, error: null, reason: null, startedAt: at('02:00'), endedAt: at('02:01'),
        pullRequest: { url, number: 7, title: first.title, branch, head: state === 'stale' ? 'b'.repeat(40) : head, state: 'open', seenAt: at('03:20') } }],
    }))
    return reviewPath('WO-7', 1, ask)
  },
})

const button = (canvasElement: HTMLElement) => within(canvasElement).findByRole('button', { name: 'Read GitHub comments and failed checks' })
const read = async (canvasElement: HTMLElement) => {
  await userEvent.click(await button(canvasElement))
  return within(canvasElement)
}

export const Unread: Story = {
  ...story('new'),
  play: async ({ canvasElement }) => { await expect(await button(canvasElement)).toBeVisible() },
}

export const FromTheWorkOrder: Story = {
  ...story('new', 'github'),
  name: 'One press on the work order reads GitHub and ticks everything',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getByRole('checkbox', { name: 'Send @ada' })).toBeChecked())
    for (const name of ['Send @review-bot', 'Send Invoices']) await expect(canvas.getByRole('checkbox', { name })).toBeChecked()
    await waitFor(() => expect(canvas.getByRole('textbox', { name: 'What should change?' })).toHaveValue('Make the changes the 2 GitHub comments ask for and fix the failed check'))
    await waitFor(() => expect(canvas.getByText(/3 chosen/)).toBeVisible())
  },
}

export const Reading: Story = {
  ...story('reading'),
  play: async ({ canvasElement }) => {
    const canvas = await read(canvasElement)
    await waitFor(() => expect(canvas.getByText('Reading GitHub on Studio Mac…')).toBeVisible())
  },
}

export const Chosen: Story = {
  ...story('chosen'),
  play: async ({ canvasElement }) => {
    const canvas = await read(canvasElement)
    await waitFor(() => expect(canvas.getByRole('checkbox', { name: 'Send @ada' })).not.toBeChecked())
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Send @ada' }))
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Send Invoices' }))
    await expect(canvas.getByRole('checkbox', { name: 'Send @review-bot' })).not.toBeChecked()
    await waitFor(() => expect(canvas.getByText(/2 chosen/)).toBeVisible())
  },
}

export const Partial: Story = {
  ...story('partial'),
  play: async ({ canvasElement }) => {
    const canvas = await read(canvasElement)
    await waitFor(() => expect(canvas.getByText('Some checks may be missing.')).toBeVisible())
    await expect(canvas.getByText('This log expired.')).toBeVisible()
  },
}

export const EarlierCommit: Story = {
  ...story('stale'),
  play: async ({ canvasElement }) => {
    const canvas = await read(canvasElement)
    await waitFor(() => expect(canvas.getByText(/Read before the newest commit/)).toBeVisible())
  },
}

export const OlderLegan: Story = {
  ...story('old'),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText(/Update Legan on Studio Mac/)).toBeVisible())
  },
}

export const Given: Story = {
  ...story('given'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getByRole('checkbox', { name: 'Reviewed @ada' })).not.toBeChecked())
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Reviewed @ada' }))
    await expect(canvas.getByRole('checkbox', { name: 'Reviewed @ada' })).toBeChecked()
  },
}

export const Refused: Story = {
  ...story('refused'),
  play: async ({ canvasElement }) => {
    const canvas = await read(canvasElement)
    await waitFor(() => expect(canvas.getByText(/Sign in to GitHub on Studio Mac/)).toBeVisible())
    await expect(await button(canvasElement)).toBeEnabled()
  },
}

export const FullRead: Story = {
  ...story('full'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const start = await button(canvasElement)
    start.focus()
    await userEvent.keyboard('{Enter}')
    const first = await canvas.findByRole('checkbox', { name: 'Send @reviewer-1' })
    const last = canvas.getByRole('checkbox', { name: 'Send Invoices 10' })
    await expect(canvas.getAllByRole('checkbox', { name: /^Send / })).toHaveLength(50)
    first.focus()
    await userEvent.keyboard(' ')
    await expect(first).toBeChecked()
    canvas.getByRole('checkbox', { name: 'Send Invoices 9' }).focus()
    await userEvent.tab()
    await userEvent.tab()
    await expect(last).toHaveFocus()
    await userEvent.keyboard(' ')
    await waitFor(() => expect(canvas.getByText(/2 chosen/)).toBeVisible())
    await expect(last).toBeChecked()
  },
}
