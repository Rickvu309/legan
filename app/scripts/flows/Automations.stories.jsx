import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Automations', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

async function run(c) {
  await userEvent.click(await c.findByLabelText('More'))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Run now' }))
}

export const RuleToReview = {
  ...page('/automation/weekly-launch-digest'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Open draft' }))
    await c.findByRole('heading', { name: 'Prepare the weekly launch digest' })
    navigate('/automation/weekly-launch-digest')
    await c.findByRole('heading', { name: 'Run history' })
    await run(c)
    const drafts = c.getAllByRole('button', { name: 'Open draft' })
    await expect(drafts).toHaveLength(2)
    await userEvent.click(drafts[0])
    await userEvent.click(await c.findByRole('button', { name: 'Review as Lan Nguyen' }))
    await userEvent.click(await c.findByRole('button', { name: 'Discard' }))
    navigate('/automation/weekly-launch-digest')
    await expect(await c.findByText('Discarded')).toBeVisible()
    await expect(c.getAllByRole('button', { name: 'Open draft' })).toHaveLength(1)
    navigate('/review/MKT-1')
    await expect(await c.findByRole('button', { name: 'Edit draft' })).toBeVisible()
  },
}

export const DocumentOnly = {
  ...page('/automation/new?team=cl'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Name' }), 'Team notes')
    await userEvent.type(c.getByRole('textbox', { name: 'Instructions' }), 'Summarize meeting notes')
    await userEvent.click(c.getByRole('button', { name: 'Edit sources' }))
    const menu = within(await screen.findByRole('dialog', { name: 'Edit sources' }))
    await userEvent.click(menu.getByRole('checkbox', { name: 'Team issues' }))
    await expect(menu.getByRole('button', { name: 'Save sources' })).toBeDisabled()
    await expect(menu.queryByRole('checkbox', { name: 'Invoice policy' })).toBeNull()
    await userEvent.click(menu.getByRole('checkbox', { name: 'Client kickoff notes' }))
    await userEvent.click(menu.getByRole('button', { name: 'Save sources' }))
    await userEvent.click(c.getByRole('button', { name: 'Test automation' }))
    await expect(await c.findByText('0 issues, 0 updates, 1 document')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Create automation' }))
    await run(c)
    await userEvent.click(await c.findByRole('button', { name: 'Open draft' }))
    await expect(await c.findByText('Client kickoff notes (revision 1)')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Reconnect Gmail' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Reconnect Gmail' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Reconnect Gmail' }))
    await userEvent.click(await c.findByRole('button', { name: 'Approve and send' }))
    await c.findByRole('heading', { name: 'Digest sent' })
    navigate('/automation/team-notes')
    await userEvent.click(await c.findByRole('button', { name: 'View receipt' }))
    await expect(await c.findByText('Minh Quân Vũ approved the digest')).toBeVisible()
  },
}

export const EmptyRun = {
  ...page('/automation/new', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Name' }), 'First report')
    await userEvent.type(c.getByRole('textbox', { name: 'Instructions' }), 'Summarize this week')
    await userEvent.click(c.getByRole('button', { name: 'Test automation' }))
    await userEvent.click(await c.findByRole('button', { name: 'Create automation' }))
    await run(c)
    await expect(await c.findByText('No matches')).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Open draft' })).toBeNull()
  },
}

export const DisabledAndPaused = {
  ...page('/settings/automations'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('switch', { name: 'Enable automations' }))
    await userEvent.click(c.getByRole('button', { name: 'Open automations' }))
    await userEvent.click(await c.findByRole('button', { name: 'Manage automations' }))
    await userEvent.click(await c.findByRole('switch', { name: 'Enable automations' }))
    navigate('/automation/weekly-launch-digest')
    await userEvent.click(await c.findByRole('button', { name: 'Pause' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Pause automation' }))
    await userEvent.click(c.getByLabelText('More'))
    await expect(await screen.findByRole('menuitem', { name: 'Run now' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: 'Resume' }))
    await expect(c.getByRole('button', { name: 'Pause' })).toBeVisible()
  },
}
