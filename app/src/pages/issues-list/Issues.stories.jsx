import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { insert, update } from '../../lib/store.js'
import { startWork } from '../assist/sessions.js'
import { page, pageParameters } from '../StoryPage.jsx'
import { sendTestMessage } from '../settings/channels.js'
import { getState } from '../../lib/store.js'

export default {
  title: 'Pages/Issues',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const MyIssues = { ...page('/issues'), name: 'My issues' }
export const MarketingIssues = { ...page('/team/mkt/issues'), name: 'Team issues' }
export const MarketingBoard = { ...page('/team/mkt/issues?view=board'), name: 'Board' }
export const Issue = { ...page('/issue/MKT-1'), name: 'Issue detail' }

// Linear's comment tools: react to the issue or a comment, and a comment's options.
export const IssueReactions = {
  ...page('/issue/MKT-1'),
  name: 'Issue reactions and comment options',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const [issueReact] = await c.findAllByRole('button', { name: 'Add reaction' })
    await userEvent.click(issueReact)
    await userEvent.click(await screen.findByRole('button', { name: 'React with 🎉' }))
    const chip = await c.findByRole('button', { name: /^🎉 1/ })
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    const comment = within(c.getByRole('article', { name: 'Comment by Lan Nguyen' }))
    await userEvent.click(comment.getByRole('button', { name: 'Comment options' }))
    const fromComment = await screen.findByRole('menuitem', { name: 'New issue from comment…' })
    await waitFor(() => expect(fromComment).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

// Opened from a list, the issue shows its place and J steps to the next one.
export const IssueFromList = {
  ...page('/team/mkt/issues'),
  name: 'Issue opened from a list',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Review the launch FAQ' }))
    const pager = () => c.getByRole('group', { name: 'Issues in this list' })
    // In Review lists before In Progress, so the issue is wherever its group puts it
    await waitFor(() => expect(pager()).toHaveTextContent(/^\d+ \/ \d+/))
    const at = Number(pager().textContent.split(' / ')[0])
    await userEvent.keyboard('j')
    await waitFor(() => expect(pager()).toHaveTextContent(new RegExp(`^${at + 1} / \\d+`)))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/team/mkt/issues'))
  },
}
export const EmptyWorkspace = {
  ...page('/issues', { fresh: true }),
  name: 'Empty list',
  // A new workspace invites the first issue instead of naming the empty tab
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { name: 'Create your first issue' })).toBeVisible()
    await expect(c.getByRole('button', { name: /Create new issue/ })).toBeVisible()
  },
}

// Triage: requests from Email and Telegram wait here until someone accepts or declines them.
const twoRequests = () => { sendTestMessage('email'); sendTestMessage('telegram') }
export const TriageView = { ...page('/team/cl/triage', { setup: twoRequests }), name: 'Triage' }
export const TriageEmpty = { ...page('/issues', { fresh: true, setup: () => `/team/${getState().teams[0].id}/triage` }), name: 'Triage, empty' }
export const IssueInTriage = { ...page('/issues', { setup: () => '/issue/' + sendTestMessage('email').id }), name: 'Issue in Triage' }

// Send a test message, find it in Triage, open it beside the list and accept it: the next request opens in its place,
// and the accepted one is a normal issue in the team.
export const AcceptFromTriage = {
  ...page('/settings/connections/email', { fresh: true }),
  name: 'Accept a request from Triage',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect' }))
    await userEvent.click(await c.findByRole('button', { name: 'Send test message' }))
    await userEvent.click(await c.findByRole('link', { name: /^Open Triage/ }))
    const list = await c.findByRole('list', { name: 'Triage' })
    const row = within(list).getAllByRole('listitem')[0]
    await expect(row).toHaveTextContent('Soạn thư chào mừng khách hàng mới')
    await expect(row).toHaveTextContent('Email')
    await userEvent.click(within(row).getByRole('button', { name: /Soạn thư chào mừng/ }))
    const bar = await c.findByRole('group', { name: 'Triage' })
    await expect(c.getByLabelText('Source')).toHaveTextContent(/Email from/)
    await userEvent.click(within(bar).getByRole('button', { name: /Accept/ }))
    await waitFor(() => expect(c.queryByRole('group', { name: 'Triage' })).toBeNull())
    await expect(within(list).queryAllByRole('listitem')).toHaveLength(0)
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    await c.findByText(/accepted the issue and moved it to Backlog/)
    await userEvent.click(c.getByRole('link', { name: /.+ Issues$/ }))
    await c.findByText('Soạn thư chào mừng khách hàng mới')
  },
}

// Key 2 declines the focused request, with an optional reason.
export const DeclineFromTriage = {
  ...page('/team/cl/triage', { setup: twoRequests }),
  name: 'Decline a request from Triage',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = await c.findByRole('list', { name: 'Triage' })
    await expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    await userEvent.keyboard('j2')
    const dialog = within(await screen.findByRole('dialog'))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Reason' }), 'Not for this team')
    await userEvent.click(dialog.getByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1))
  },
}

// Delegated to Legan: the preview engine plays a whole session on the issue, from the plan to the file and the comment.
export const IssueSession = {
  ...page('/issue/MKT-84', { setup: () => { startWork({ issue: 'MKT-84' }) } }),
  name: 'Issue delegated to Legan',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await waitFor(() => expect(card.getByText('finished')).toBeVisible(), { timeout: 15000 })
    await expect(card.getByRole('region', { name: 'Plan' })).toBeVisible()
    await expect(c.getAllByText('In Progress').length).toBeGreaterThan(0)
    await userEvent.click(card.getByRole('button', { name: /^draft\.md/ }))
    const file = within(await screen.findByRole('dialog', { name: 'draft.md' }))
    await waitFor(() => expect(file.getByRole('heading', { name: 'Tóm tắt' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await userEvent.click(card.getByRole('button', { name: 'Session options' }))
    const again = await screen.findByRole('menuitem', { name: 'Run again' })
    await waitFor(() => expect(again).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

// Asking @Legan in a comment: Legan's work is the last reply in that comment's thread, and the reply line continues it.
export const IssueMention = {
  ...page('/issue/MKT-84', {
    setup: () => {
      const ask = { id: 'act-ask', kind: 'comment', who: 'mv', text: '@Legan draft five survey questions', time: '9:00 AM', replies: [] }
      update(s => ({ activity: { ...s.activity, 'MKT-84': [...(s.activity['MKT-84'] || []), ask] } }))
      startWork({ issue: 'MKT-84', prompt: 'draft five survey questions' })
    },
  }),
  name: 'Issue asked @Legan in a comment',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const thread = within(await c.findByRole('article', { name: /^Comment by Minh/ }))
    await waitFor(() => expect(thread.getByText('finished')).toBeVisible(), { timeout: 15000 })
    await expect(c.queryByRole('article', { name: 'Comment by Legan' })).toBeNull()
    await expect(thread.getAllByText(/draft five survey questions/)).toHaveLength(1)
    await expect(thread.getByRole('textbox', { name: 'Leave a reply…' })).toBeEnabled()
  },
}

// No computer connected yet: delegating asks to connect one, and the button goes to This computer.
export const IssueNoComputer = {
  ...page('/issue/CL-1', {
    fresh: true,
    setup: () => {
      const team = getState().teams[0]
      const id = team.key + '-1'
      insert('issues', { id, team: team.id, title: 'Viết tóm tắt 5 dòng về Nghị định 13/2023, lưu vào tom-tat.md', description: '', status: 'todo', priority: 'none', assignee: null, creator: 'mv', labels: [], project: null, subscribed: true })
      startWork({ issue: id })
      return '/issue/' + id
    },
  }),
  name: 'Issue delegated without a computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await expect(await card.findByText('needs your input')).toBeVisible()
    await userEvent.click(card.getByRole('button', { name: 'Connect this computer' }))
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/settings/agents/computer'))
  },
}
