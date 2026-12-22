import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.ts'
import { page } from '../../src/pages/StoryPage.tsx'
import { update } from '../../src/lib/store.ts'

export default { title: 'Checks/Workspace', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

export const TeamProjectToIssue = {
  ...page('/team/cl/projects'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New project' }))
    const project = within(await screen.findByRole('dialog', { name: 'New project' }))
    await waitFor(() => expect(project.getByRole('button', { name: 'Team Client work' })).toBeVisible())
    await userEvent.type(project.getByRole('textbox', { name: 'Project name' }), 'Client renewals')
    await userEvent.click(project.getByRole('button', { name: 'Create project' }))
    await userEvent.click(await c.findByRole('tab', { name: 'Issues' }))
    await userEvent.click(await c.findByRole('button', { name: /^Create new issue/ }))
    const issue = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await waitFor(() => expect(issue.getByRole('button', { name: 'CL' })).toBeVisible())
    await waitFor(() => expect(issue.getByRole('button', { name: 'Client renewals' })).toBeVisible())
    await userEvent.type(issue.getByRole('textbox', { name: 'Issue title' }), 'Renew client contract')
    await userEvent.click(issue.getByRole('button', { name: 'Create issue' }))
    await expect(await c.findByText('Renew client contract')).toBeVisible()
  },
}

export const SoloWorkItemsAreAssigned = {
  ...page('/team/cl/projects', { setup: () => update(s => ({ people: s.people.filter(p => p.id === s.session.me) })) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New project' }))
    const project = within(await screen.findByRole('dialog', { name: 'New project' }))
    await userEvent.type(project.getByRole('textbox', { name: 'Project name' }), 'Client renewals')
    await userEvent.click(project.getByRole('button', { name: 'Create project' }))
    await userEvent.click(await c.findByRole('tab', { name: 'Issues' }))
    await userEvent.click(await c.findByRole('button', { name: /^Create new issue/ }))
    const inProject = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await userEvent.type(inProject.getByRole('textbox', { name: 'Issue title' }), 'Renew client contract')
    await userEvent.click(inProject.getByRole('button', { name: 'Create issue' }))
    await expect(await c.findByText('Renew client contract')).toBeVisible()
    navigate('/issues')
    await c.findByRole('tab', { name: 'Assigned' })
    await userEvent.keyboard('c')
    const fromIssues = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await userEvent.type(fromIssues.getByRole('textbox', { name: 'Issue title' }), 'Prepare client agenda')
    await userEvent.click(fromIssues.getByRole('button', { name: 'Create issue' }))
    await userEvent.click(c.getByRole('tab', { name: 'Assigned' }))
    await waitFor(() => expect(c.getByText('Prepare client agenda')).toBeVisible())
    await waitFor(() => expect(c.getByText('Renew client contract')).toBeVisible())
  },
}

export const InitiativeProjects = {
  ...page('/initiatives'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New initiative' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New initiative' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Name' }), 'January expansion')
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Client tax briefing' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Create initiative' }))
    await userEvent.click(await c.findByRole('tab', { name: 'Projects' }))
    await expect(await c.findByText('Client tax briefing')).toBeVisible()
    await userEvent.click(await c.findByRole('button', { name: 'New project' }))
    const project = within(await screen.findByRole('dialog', { name: 'New project' }))
    await userEvent.type(project.getByRole('textbox', { name: 'Project name' }), 'Workshop')
    await userEvent.click(project.getByRole('button', { name: 'Create project' }))
    await c.findByRole('tab', { name: 'Issues' })
    navigate('/initiative/january-expansion?tab=projects')
    await expect(await c.findByText('Workshop')).toBeVisible()
    await expect(c.getByText('Client tax briefing')).toBeVisible()
  },
}

export const TeamDocument = {
  ...page('/team/cl/documents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New document' }))
    await waitFor(() => expect(within(c.getByRole('main')).getAllByRole('link', { name: 'Client work' })).toHaveLength(1))
    await userEvent.type(c.getByRole('textbox', { name: 'Title' }), 'Statement of work')
    navigate('/team/cl/documents')
    await expect(await c.findByRole('link', { name: 'Statement of work' })).toBeVisible()
    navigate('/team/mkt/documents')
    await c.findByRole('link', { name: 'Tax alert brief' })
    await expect(c.queryByRole('link', { name: 'Statement of work' })).toBeNull()
  },
}

export const AccessRequest = {
  ...page('/document/invoice-policy'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Add a note' }), 'Checking invoice 1042')
    await userEvent.click(c.getByRole('button', { name: 'Request access' }))
    await c.findByRole('button', { name: 'Withdraw request' })
    navigate('/workspace')
    await userEvent.click(await c.findByRole('link', { name: /^Invoice policy/ }))
    await userEvent.click(await c.findByRole('button', { name: 'Withdraw request' }))
    await expect(await c.findByRole('button', { name: 'Request access' })).toBeVisible()
  },
}

export const GroupedView = {
  ...page('/team/mkt/issues', { setup: () => update({ issuesList: {
    filters: { 'team:mkt': [{ field: 'project', values: ['q1-launch'] }] },
    prefs: { 'team:mkt': { grouping: 'assignee' } },
  } }) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Save view' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New view' }))
    await userEvent.clear(dialog.getByRole('textbox', { name: /Name/ }))
    await userEvent.type(dialog.getByRole('textbox', { name: /Name/ }), 'Launch owners')
    await userEvent.click(dialog.getByRole('button', { name: 'Save view' }))
    navigate('/views')
    await userEvent.click(await c.findByText('Launch owners'))
    const group = await c.findByRole('button', { name: /Lan Nguyễn 5/ })
    await userEvent.click(group)
    await expect(group).toHaveAttribute('aria-expanded', 'false')
    const faq = c.getByRole('button', { name: 'Review the client FAQ' })
    await expect(faq.closest('[inert]')).not.toBeNull()
    await userEvent.click(group)
    await expect(faq.closest('[inert]')).toBeNull()
    await expect(faq).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Follow up on invoice 1042' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'View options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete view' }))
    await c.findByRole('button', { name: 'New view' })
    await expect(c.queryByText('Launch owners')).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await expect(await c.findByText('Launch owners')).toBeVisible()
  },
}

export const ProjectWithMilestone = {
  ...page('/projects'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New project' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New project' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Project name' }), 'Client renewals')
    await userEvent.click(within(dialog.getByRole('region', { name: 'Milestones' })).getByRole('button', { name: 'Add' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Milestone name' }), 'Complete the account handover{Enter}')
    const remove = dialog.getByRole('button', { name: 'Remove Complete the account handover' })
    remove.focus()
    await expect(remove).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Create project' })).toBeEnabled()
  },
}
