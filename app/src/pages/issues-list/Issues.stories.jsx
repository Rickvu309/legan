import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { insert } from '../../lib/store.js'
import { startWork } from '../assist/sessions.js'
import { page, pageParameters } from '../StoryPage.jsx'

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
export const EmptyWorkspace = { ...page('/issues', { fresh: true }), name: 'Empty list' }

// Delegated to Legan: the preview engine plays a whole session on the issue, from the plan to the file and the comment.
export const IssueSession = {
  ...page('/issue/MKT-84', { setup: () => { startWork({ issue: 'MKT-84' }) } }),
  name: 'Issue delegated to Legan',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await waitFor(() => expect(card.getByText('Done')).toBeVisible(), { timeout: 15000 })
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

// No computer connected yet: delegating asks to connect one, and the button goes to This computer.
export const IssueNoComputer = {
  ...page('/issue/CL-1', {
    fresh: true,
    setup: () => {
      insert('issues', { id: 'CL-1', team: 'cl', title: 'Viết tóm tắt 5 dòng về Nghị định 13/2023, lưu vào tom-tat.md', description: '', status: 'todo', priority: 'none', assignee: null, creator: 'mv', labels: [], project: null, subscribed: true })
      startWork({ issue: 'CL-1' })
    },
  }),
  name: 'Issue delegated without a computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await expect(await card.findByText('Needs input')).toBeVisible()
    await userEvent.click(card.getByRole('button', { name: 'Connect this computer' }))
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/settings/agents/computer'))
  },
}
