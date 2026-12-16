import { expect, userEvent, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.jsx'
import { demoState } from './computer.js'

export default {
  title: 'Pages/Settings',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const SettingsAccount = { ...page('/settings/account'), name: 'Account' }
export const Settings = { ...page('/settings/workspace'), name: 'Workspace' }
export const SettingsMembers = { ...page('/settings/members'), name: 'Members' }
export const SettingsTeams = { ...page('/settings/teams'), name: 'Teams' }
export const SettingsLabels = { ...page('/settings/labels'), name: 'Labels' }
export const SettingsTemplates = { ...page('/settings/templates'), name: 'Templates' }
export const SettingsDocumentTemplate = { ...page('/settings/templates/cong-van'), name: 'Document template' }
export const SettingsImport = { ...page('/settings/import'), name: 'Import' }
export const SettingsBilling = { ...page('/settings/billing'), name: 'Billing' }
export const SettingsTemplatesEmpty = { ...page('/settings/templates', { fresh: true }), name: 'No templates' }
export const SettingsAuditEmpty = { ...page('/settings/audit', { fresh: true }), name: 'Empty audit log' }

// This computer. Storybook has no Legan worker, so the page shows the preview with the sample computer.
export const SettingsThisComputer = { ...page('/settings/agents/computer'), name: 'This computer' }
export const SettingsComputerCodexSandbox = {
  ...page('/settings/agents/computer', { setup: () => demoState('codex_sandbox') }),
  name: 'This computer, Codex can’t write files',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('group', { name: 'Codex can’t write files on this computer' })
    await expect(c.getByText(/bubblewrap isn’t installed/)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Use Claude Code instead' }))
    await expect(c.getByRole('switch', { name: 'Codex enabled' })).toHaveAttribute('aria-checked', 'false')
    await expect(c.getByRole('button', { name: 'Default agent: Claude Code' })).toBeVisible()
  },
}
export const SettingsComputerNoWorker = { ...page('/settings/agents/computer', { fresh: true }), name: 'This computer, no worker' }

// Email and Telegram
export const SettingsEmail = { ...page('/settings/connections/email'), name: 'Email' }
export const SettingsEmailConnect = {
  ...page('/settings/connections/email', { fresh: true }),
  name: 'Email, connect and add a sender',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect' }))
    await c.findByRole('region', { name: 'Allowed senders' })
    const field = c.getByRole('textbox', { name: 'Sender email' })
    await userEvent.type(field, 'lan@minhcorp.vn{Enter}')
    await expect(c.getByText('lan@minhcorp.vn')).toBeVisible()
    await userEvent.type(field, 'lan@minhcorp.vn{Enter}')
    await expect(field).toHaveAccessibleDescription('This address is already allowed.')
  },
}
export const SettingsTelegram = { ...page('/settings/connections/telegram'), name: 'Telegram' }
export const SettingsTelegramLink = {
  ...page('/settings/connections/telegram', { fresh: true }),
  name: 'Telegram, link with a code',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Link account' }))
    await expect(c.getByText(/use 482915/)).toBeVisible()
    await expect(canvasElement.querySelector('a[href*="t.me"]')).toBeNull()
    const code = c.getByRole('textbox', { name: 'Code' })
    await userEvent.type(code, '111111{Enter}')
    await expect(code).toHaveAccessibleDescription(/does not match/)
    await userEvent.clear(code)
    await userEvent.type(code, '482915{Enter}')
    await c.findByText(/Linked to @/)
    await c.findByRole('button', { name: 'Send test message' })
  },
}

export const SettingsPreferences = { ...page('/settings/preferences'), name: 'Preferences' }
export const SettingsNotifications = { ...page('/settings/notifications'), name: 'Notifications' }
export const SettingsGmail = { ...page('/settings/connections/gmail'), name: 'Gmail' }
