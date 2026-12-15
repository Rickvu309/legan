import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Settings', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const pick = async (button, option) => {
  await userEvent.click(button)
  const menu = await screen.findByRole('menu')
  await userEvent.click([...menu.querySelectorAll('[role^=menuitem]')].find(el => el.textContent.trim().startsWith(option)))
}

// A first connect in an empty workspace must not claim a CL-16 draft was restored.
export const GmailFirstConnectRestoresNothing = {
  ...page('/settings/connections/gmail', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(c.getByText(/^Connected as/)).toBeVisible())
    await expect(c.queryByText('Draft restored')).toBeNull()
    await expect(c.queryByText(/Reconnected/)).toBeNull()
  },
}

// Opening the audit log from Security shows every event, including ones settings just logged.
export const AuditLogShowsNewEvents = {
  ...page('/settings/security'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('switch', { name: 'Google sign-in' }))
    navigate('/settings/audit')
    const search = await c.findByRole('textbox', { name: 'Search the audit log' })
    await expect(search).toHaveValue('')
    await expect(c.getByText('Turned off Google sign-in')).toBeVisible()
  },
}

// Reviews > Default approver and Agents > Legan > Approver are one setting.
export const ReviewsApproverMatchesAgent = {
  ...page('/settings/reviews'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('switch', { name: 'Require approval' })).toBeNull()
    await pick(await c.findByRole('button', { name: /^Default approver:/ }), 'Team lead')
    navigate('/settings/agents/legan')
    await expect(await c.findByRole('button', { name: 'Approver: Team lead' })).toBeVisible()
  },
}

// The help under "Who can assign work" describes the chosen value.
export const AssignersHelpFollowsValue = {
  ...page('/settings/agents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = (await c.findByText('Who can assign work')).closest('[aria-haspopup=menu]')
    await pick(row, 'Anyone')
    await expect(c.getByText('Any member of the workspace.')).toBeVisible()
  },
}

// Change plan works with arrow keys, like a radio group.
export const ChangePlanArrowKeys = {
  ...page('/settings/billing'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Change plan' }))
    const d = within(await screen.findByRole('dialog', { name: 'Change plan' }))
    const current = d.getByRole('radio', { checked: true })
    current.focus()
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(d.getByRole('radio', { checked: true })).not.toBe(current))
    await expect(d.getByRole('radio', { checked: true })).toHaveFocus()
    await expect(d.getByRole('button', { name: 'Change plan' })).toBeEnabled()
  },
}

// An expired card is rejected, and Enter in the card number field submits.
export const ExpiredCardRejected = {
  ...page('/settings/billing'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByText('Payment method'))
    const d = within(await screen.findByRole('dialog', { name: 'Update payment method' }))
    await userEvent.type(d.getByRole('textbox', { name: 'Expiry' }), '12/26')
    await userEvent.type(d.getByRole('textbox', { name: 'Card number' }), '4111111111111111{Enter}')
    await expect(d.getByText('This card has expired')).toBeVisible()
    await userEvent.keyboard('{Escape}')
  },
}

// A free workspace with no card asks for one before switching to a paid plan.
export const PaidPlanNeedsCard = {
  ...page('/settings/billing', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Change plan' }))
    let d = within(await screen.findByRole('dialog', { name: 'Change plan' }))
    await userEvent.click(d.getByRole('radio', { name: /^Team/ }))
    await userEvent.click(d.getByRole('button', { name: 'Add card' }))
    d = within(await screen.findByRole('dialog', { name: 'Update payment method' }))
    await userEvent.type(d.getByRole('textbox', { name: 'Card number' }), '4111111111111111')
    await userEvent.type(d.getByRole('textbox', { name: 'Expiry' }), '12/29{Enter}')
    await waitFor(() => expect(c.getByText('Team plan for', { exact: false })).toBeVisible())
  },
}

// Leaving one of your own teams removes it from Your teams.
export const LeaveOwnTeamUpdatesSidebar = {
  ...page('/settings/members/mv'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('switch', { name: 'Member of Operations' }))
    await userEvent.click(c.getByRole('button', { name: 'Save changes' }))
    const nav = within(await c.findByRole('navigation', { name: 'Settings sections' }))
    await waitFor(() => expect(nav.queryByRole('link', { name: 'Operations' })).toBeNull())
  },
}

// Moving between two members resets the form instead of carrying the first one's edits.
export const MemberFormResetsPerPerson = {
  ...page('/settings/members/ln'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await pick(await c.findByRole('button', { name: /^Workspace role:/ }), 'Admin')
    navigate('/settings/members/tn')
    await expect(await c.findByRole('button', { name: 'Workspace role: Member' })).toBeVisible()
  },
}

// The code screen opened cold, with no code sent, goes back to the email step.
export const CodeScreenNeedsEmail = {
  ...page('/auth/code', { signedOut: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('heading', { name: 'Log in with email' })).toBeVisible())
  },
}
