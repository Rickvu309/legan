import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Sessions', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

async function signIn(c) {
  await userEvent.click(await c.findByRole('button', { name: 'Continue with Google' }))
  await c.findByRole('navigation', { name: 'Main' }, { timeout: 3000 })
}

export const HomeAfterLogin = {
  ...page('/settings/preferences'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Default home view: My issues' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Inbox' }))
    navigate('/workspace')
    await userEvent.click(await c.findByRole('button', { name: /Workspace menu for Minh Corp/ }))
    // Like Linear, Log out shows its shortcut, which is part of the item's name.
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Log out/ }))
    await signIn(c)
    await expect(await c.findByRole('button', { name: 'Inbox options' })).toBeVisible()
  },
}

export const CancelEmail = {
  ...page('/auth/email', { signedOut: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Email address' }), 'demo@example.com{Enter}')
    await userEvent.click(c.getByRole('link', { name: 'Back to login' }))
    await signIn(c)
    await expect(await c.findByRole('checkbox', { name: 'Select MKT-1' })).toBeVisible()
  },
}

async function switchTo(c, name) {
  await userEvent.keyboard('ow')
  const find = await screen.findByRole('textbox', { name: 'Find a workspace' })
  await userEvent.type(find, name + '{Enter}')
  await waitFor(() => expect(c.getByRole('button', { name: new RegExp('Workspace menu for ' + name) })).toBeVisible())
}

export const WorkspaceIsolation = {
  ...page('/workspace'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'Workspace options' })
    await switchTo(c, 'Personal')
    navigate('/document/new')
    await userEvent.type(await c.findByRole('textbox', { name: 'Title' }), 'Personal plans')
    navigate('/documents?tab=mine')
    await c.findByRole('link', { name: 'Personal plans' })
    await switchTo(c, 'Minh Corp')
    navigate('/documents?tab=mine')
    await c.findByRole('button', { name: 'Documents menu' })
    await expect(c.queryByRole('link', { name: 'Personal plans' })).toBeNull()
    await switchTo(c, 'Personal')
    navigate('/documents?tab=mine')
    await expect(await c.findByRole('link', { name: 'Personal plans' })).toBeVisible()
  },
}

export const DeleteWorkspace = {
  ...page('/settings/workspace'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Delete workspace' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Delete Minh Corp?' }))
    const name = dialog.getByRole('textbox', { name: 'Workspace name' })
    await userEvent.type(name, 'Minh')
    await expect(dialog.getByRole('button', { name: 'Delete workspace' })).toBeDisabled()
    await userEvent.type(name, ' Corp{Enter}')
    // The workspace left is a new one, so signing in opens its start guide.
    await userEvent.click(await c.findByRole('button', { name: 'Continue with Google' }))
    await c.findByRole('heading', { name: 'What kind of work do you do?' })
    await userEvent.click(c.getByRole('link', { name: 'Finish later' }))
    await c.findByRole('button', { name: /Workspace menu for Personal/ })
    await userEvent.keyboard('ow')
    const list = within(await screen.findByRole('listbox', { name: 'Workspaces' }))
    await expect(list.queryByRole('option', { name: /Minh Corp/ })).toBeNull()
    await expect(list.getByRole('option', { name: /Personal/ })).toBeVisible()
    await userEvent.keyboard('{Escape}')
  },
}
