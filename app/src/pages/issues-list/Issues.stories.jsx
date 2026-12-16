import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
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

// Send a test message, find it in Triage, accept it, and it is a normal issue in the team.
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
