import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/People', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

export const TeamInvitation = {
  ...page('/team/cl'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: '3 members' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Invite people' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Invite people' }))
    await expect(dialog.getByRole('checkbox', { name: 'Client work' })).toBeChecked()
    await expect(dialog.getByRole('checkbox', { name: 'Marketing' })).not.toBeChecked()
    await userEvent.click(dialog.getByRole('button', { name: /^Guest/ }))
    await expect(dialog.queryByRole('checkbox', { name: 'Client work' })).toBeNull()
    await userEvent.type(dialog.getByRole('textbox', { name: 'Email addresses' }), 'tariq@example.com')
    await userEvent.click(dialog.getByRole('button', { name: 'Send invitation' }))
    await c.findByRole('heading', { name: 'Invitation sent' })
    await expect(c.getByText('No teams yet')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Revoke invitation' }))
    await c.findByRole('button', { name: 'Invite' })
    await expect(c.queryByText('tariq@example.com')).toBeNull()
  },
}

export const ArchiveAndRestore = {
  ...page('/settings/teams'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    async function action(name) {
      await userEvent.click(await c.findByRole('button', { name: 'More for Marketing' }))
      await userEvent.click(await screen.findByRole('menuitem', { name }))
    }
    await action('Make private')
    await expect(await c.findByRole('row', { name: /Marketing.*Private/ })).toBeVisible()
    await action('Archive team')
    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(c.queryByRole('link', { name: 'Marketing MKT' })).toBeNull())
    navigate('/teams')
    await c.findByRole('table', { name: 'Teams' })
    await expect(c.queryByRole('row', { name: /Marketing/ })).toBeNull()
    navigate('/settings/teams')
    await userEvent.click(await c.findByRole('button', { name: 'Show teams: Active' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Archived' }))
    await action('Restore team')
    navigate('/teams')
    await expect(await c.findByRole('row', { name: /Marketing.*Private/ })).toBeVisible()
  },
}

export const TemplateEditor = {
  ...page('/settings/templates/new'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Name' }), 'First contact')
    await userEvent.type(c.getByRole('textbox', { name: 'Subject' }), 'Welcome to the team')
    await userEvent.type(c.getByRole('textbox', { name: 'Message' }), 'Here are your next steps.')
    await userEvent.click(c.getByRole('button', { name: 'Save template' }))
    await userEvent.click(await c.findByText('First contact'))
    await expect(await c.findByRole('textbox', { name: 'Subject' })).toHaveValue('Welcome to the team')
    await expect(c.getByRole('textbox', { name: 'Message' })).toHaveTextContent('Here are your next steps.')
  },
}

export const InviteLongAddress = {
  ...page('/members'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Invite' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Invite people' }))
    const email = 'customer-experience.operations@example.com'
    await userEvent.type(dialog.getByRole('textbox', { name: 'Email addresses' }), email + '{Enter}')
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Remove ' + email })).toBeVisible())
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Finance' }))
    await expect(dialog.getByRole('checkbox', { name: 'Finance' })).toBeChecked()
  },
}
