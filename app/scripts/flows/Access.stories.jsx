import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Access', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

export const PauseAndResume = {
  ...page('/settings/agents/legan'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('switch', { name: 'Enable Legan' }))
    await expect(c.getByRole('button', { name: 'Test with a brief' })).toBeDisabled()
    navigate('/issue/MKT-1')
    await c.findByRole('button', { name: 'Add to favorites' })
    // Like Linear, Build stays where it is, turned off, while Legan can't work here.
    await expect(c.getByRole('button', { name: 'Build' })).toBeDisabled()
    navigate('/workbench')
    await expect(await c.findByText('Legan is paused')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Manage permissions' }))
    await userEvent.click(await c.findByRole('switch', { name: 'Enable Legan' }))
    await userEvent.click(c.getByRole('button', { name: 'Test with a brief' }))
    // Like Linear, Work's composer opens on Chat; Code starts work on this computer again.
    await userEvent.click(await c.findByRole('radio', { name: 'Code' }))
    await expect(await c.findByRole('button', { name: 'Start coding' })).toBeVisible()
  },
}

export const RestrictTeam = {
  ...page('/settings/agents/legan'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /^Teams Legan/ }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Marketing' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: 'Test with a brief' }))
    await userEvent.click(await c.findByRole('button', { name: 'Add to chat' }))
    await screen.findByRole('menuitemcheckbox', { name: /^FIN-32 / })
    await expect(screen.queryByRole('menuitemcheckbox', { name: /^MKT-/ })).toBeNull()
    await expect(screen.queryByRole('menuitemcheckbox', { name: 'Q1 launch brief' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    // Legan's session on the Q1 launch email belongs to Marketing.
    navigate('/workbench/email')
    await expect(await c.findByText('Legan doesn’t have access to this team')).toBeVisible()
  },
}

export const DraftsOnly = {
  ...page('/settings/agents/legan'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /^Send through/ }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Drafts only, never send' }))
    navigate('/review/FIN-32')
    await userEvent.click(await c.findByRole('button', { name: 'Use Mai’s address' }))
    await expect(await c.findByRole('button', { name: 'Drafts only' })).toBeDisabled()
    await expect(c.queryByRole('button', { name: 'Approve and send' })).toBeNull()
    navigate('/agent')
    await c.findByRole('button', { name: 'Manage permissions' })
    await expect(await c.findByText('Drafts only')).toBeVisible()
  },
}

export const RecoverMailbox = {
  ...page('/settings/connections/gmail'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Reconnect' }))
    await userEvent.click(await c.findByRole('button', { name: 'Review draft' }))
    await c.findByRole('heading', { name: 'Review recovered draft' })
    await userEvent.click(c.getByRole('button', { name: 'Approve and send' }))
    await expect(await c.findByRole('heading', { name: 'Email sent' })).toBeVisible()
    navigate('/settings/connections/gmail')
    await c.findByRole('heading', { name: 'Mailbox permissions' })
    await expect(c.queryByText('Draft restored')).toBeNull()
  },
}

export const RetryFailedOnly = {
  ...page('/review/MKT-1'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const click = async name => userEvent.click(await c.findByRole('button', { name }))
    await click('More')
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Delays, then fails 12' }))
    await click('Request Lan’s review')
    await click('More')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Review as Lan Nguyen' }))
    await click('Approve audience')
    await click('Reconnect Gmail')
    const dialog = within(await screen.findByRole('dialog', { name: 'Reconnect Gmail' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Reconnect Gmail' }))
    await c.findByRole('heading', { name: 'Final review' })
    await click('Approve and send')
    await click('Check again')
    await click('Review failed messages')
    await expect(c.getByText('12 failed addresses only')).toBeVisible()
    await click('Approve and retry')
    await expect(await c.findByRole('heading', { name: 'Email sent' })).toBeVisible()
    await expect(c.getByText('Gmail accepted the remaining 12 messages')).toBeVisible()
    await waitFor(() => expect(c.queryByRole('button', { name: 'Approve and retry' })).toBeNull())
  },
}
