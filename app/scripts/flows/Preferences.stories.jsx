import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Preferences', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

export const CalendarStart = {
  ...page('/settings/preferences'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await screen.findByRole('button', { name: /^First day of the week:/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Saturday' }))
    navigate('/issues')
    await c.findByRole('checkbox', { name: 'Select ADV-1' })
    await userEvent.keyboard('j{Shift>}D{/Shift}')
    const dialog = within(await screen.findByRole('dialog', { name: 'Due date' }))
    await expect(dialog.getAllByRole('columnheader')[0]).toHaveAccessibleName('saturday')
    await userEvent.keyboard('{Escape}')
  },
}

export const DocumentDefaults = {
  ...page('/settings/documents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Default access: Only me' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Workspace' }))
    await userEvent.click(c.getByRole('switch', { name: 'Version history' }))
    await userEvent.click(c.getByRole('switch', { name: 'Allow export' }))
    await userEvent.click(c.getByRole('button', { name: 'Open documents' }))
    await userEvent.click(await c.findByRole('button', { name: 'New document' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^New document/ }))
    const title = await c.findByRole('textbox', { name: 'Title' })
    await userEvent.type(title, 'New project briefing')
    await expect(title).toHaveValue('New project briefing')
    await expect(title).toHaveFocus()
    await expect(c.queryByRole('button', { name: 'Version history' })).toBeNull()
    await expect(c.queryByRole('button', { name: 'Export' })).toBeNull()
    navigate('/workspace?tab=documents')
    await expect(await c.findByText('New project briefing')).toBeVisible()
  },
}

export const WorkAndInitiatives = {
  ...page('/settings/initiatives'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('switch', { name: 'Enable initiatives' }))
    navigate('/settings/work')
    await userEvent.click(await c.findByRole('switch', { name: 'Enable Work' }))
    navigate('/issues')
    await c.findByRole('checkbox', { name: 'Select ADV-1' })
    await expect(c.queryByRole('link', { name: 'Initiatives' })).toBeNull()
    await expect(c.queryByRole('link', { name: 'Work' })).toBeNull()
    navigate('/workbench/email')
    await waitFor(() => expect(c.getByRole('button', { name: 'Documents and details' })).toHaveAttribute('aria-expanded', 'false'))
  },
}

export const DisplayPreferences = {
  ...page('/settings/preferences'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const select = async (name, choice) => {
      await userEvent.click(await screen.findByRole('button', { name }))
      await userEvent.click(await screen.findByRole('menuitemradio', { name: choice }))
    }
    await select(/^Display names:/, 'First name')
    await select(/^Time format:/, '24-hour')
    await select(/^Language:/, 'Tiếng Việt')
    navigate('/issue/ADV-1')
    await expect(await c.findByRole('button', { name: /Assignee: Tuấn$/ })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Due date: Jan 15, 09:00 ICT' })).toBeVisible()
    await expect(c.getByRole('link', { name: 'Hộp thư' })).toBeVisible()
    await userEvent.click(c.getByRole('link', { name: 'Hộp thư' }))
    await expect(await c.findByRole('button', { name: 'Lọc' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Chỉ hiện mục chưa đọc' }))
    await expect(c.getByRole('option', { name: /FIN-32/ })).toBeVisible()
    await waitFor(() => expect(c.queryByRole('option', { name: /ADV-1/ })).toBeNull())
  },
}

export const CollapsedReviewSources = {
  ...page('/settings/preferences'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await screen.findByRole('switch', { name: 'Show sources beside drafts' }))
    navigate('/review/ADV-1')
    const show = await c.findByRole('button', { name: 'Show sources' })
    await expect(c.queryByRole('link', { name: /Tax alert brief/ })).toBeNull()
    await userEvent.click(show)
    await expect(c.getByRole('link', { name: /Tax alert brief/ })).toBeVisible()
  },
}

export const ProjectHealth = {
  ...page('/settings/project-statuses'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('switch', { name: 'Project health' }))
    navigate('/projects')
    await c.findByRole('columnheader', { name: 'Status' })
    await expect(c.queryByRole('columnheader', { name: 'Health' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Status/ }))
    await screen.findByRole('menuitemcheckbox', { name: 'Planned' })
    await expect(screen.queryByRole('menuitem', { name: /^Health/ })).toBeNull()
    await userEvent.keyboard('{Escape}')
  },
}

export const NewWorkspaceLandsOnWork = {
  ...page('/', { fresh: true }),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/workbench'))
  },
}

export const SavedHomeStillDecides = {
  ...page('/'),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/issues'))
  },
}
