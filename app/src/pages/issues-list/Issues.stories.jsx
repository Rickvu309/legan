import { expect, within } from 'storybook/test'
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
