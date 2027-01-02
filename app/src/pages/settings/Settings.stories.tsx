import { useEffect, useState } from 'react'
import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, spyOn, userEvent, waitFor, within } from 'storybook/test'
import { pageMain } from '../../design-system/testing/pageMain.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { api } from '../../lib/remote/index.ts'
import { demoState } from '../../lib/agent/computer.ts'
import { factoryOn } from '../../lib/available.ts'
import { getState, reset, update } from '../../lib/store.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { Input } from '../../design-system/index.ts'
import { Workspace } from './personal.tsx'
import { openAddComputer } from './addComputer.tsx'
import type { Computer } from '../../../../shared/index.ts'

const meta = {
  title: 'Pages/Settings',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const oneSurface = async (canvasElement: HTMLElement) => {
  const c = within(canvasElement)
  const nav = within(await c.findByRole('navigation', { name: 'Settings sections' }))
  await expect(screen.queryByRole('dialog')).toBeNull()
  await expect(c.getAllByRole('navigation', { name: /settings/i })).toHaveLength(1)
  await expect(c.getAllByRole('textbox', { name: 'Search settings' })).toHaveLength(1)
  await expect(c.getAllByRole('link', { name: 'Back to app' })).toHaveLength(1)
  return { c, nav }
}
export const SettingsPersonal: Story = {
  ...page('/settings/preferences'),
  name: 'Personal settings',
  play: async ({ canvasElement }) => {
    const { c, nav } = await oneSurface(canvasElement)
    await expect(nav.getByRole('link', { name: 'Preferences' })).toHaveAttribute('aria-current', 'page')
    await expect(c.getByRole('heading', { level: 1, name: 'Preferences' })).toBeVisible()
    const groups = [...canvasElement.querySelectorAll('.s-group')].map(g => g.textContent)
    await expect(groups[0]).toBe('My account')
    for (const name of ['Profile', 'Notifications', 'Appearance']) await expect(nav.getByRole('link', { name })).toBeVisible()
    await userEvent.click(nav.getByRole('link', { name: 'Appearance' }))
    await expect(await c.findByRole('heading', { level: 1, name: 'Appearance' })).toBeVisible()
    await userEvent.click(nav.getByRole('link', { name: 'Workspace' }))
    await expect(await c.findByRole('heading', { level: 1, name: 'Workspace' })).toBeVisible()
    await oneSurface(canvasElement)
  },
}
export const SettingsAppearance: Story = {
  ...page('/settings/appearance'),
  name: 'Appearance',
  play: async ({ canvasElement }) => {
    const root = canvasElement.ownerDocument.documentElement
    const { c } = await oneSurface(canvasElement)
    const customize = c.getByRole('button', { name: 'Customize' })
    await expect(customize).toHaveClass('btn', 'secondary', 'md')
    await expect(getComputedStyle(customize).boxShadow).not.toBe('none')
    const pointer = c.getByRole('switch', { name: 'Use pointer cursors' })
    await expect(root).not.toHaveAttribute('data-pointer-cursors')
    await userEvent.click(pointer)
    await waitFor(() => expect(root).toHaveAttribute('data-pointer-cursors'))
    await userEvent.click(pointer)
    await waitFor(() => expect(root).not.toHaveAttribute('data-pointer-cursors'))
  },
}
export const SettingsAccount: Story = { ...page('/settings/account'), name: 'Account' }
export const SettingsAccountData: Story = {
  ...page('/settings/account'),
  name: 'Account, how to ask about your data',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const search = await c.findByRole('textbox', { name: 'Search settings' })
    const nav = within(c.getByRole('navigation', { name: 'Settings sections' }))
    for (const words of ['delete my account', 'export my data']) {
      await userEvent.clear(search)
      await userEvent.type(search, words)
      await expect(nav.getByRole('link', { name: 'Profile' })).toBeVisible()
    }
    await userEvent.clear(search)
    await expect(c.getByText('Your data')).toBeVisible()
    await expect(c.getByRole('link', { name: 'support@legan.app' })).toHaveAttribute('href', 'mailto:support@legan.app')
  },
}
export const SettingsPictureWords: Story = {
  ...page('/settings/account'),
  name: 'Color and logo rows promise only what they offer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { level: 1, name: 'Profile' })
    await expect(c.getByText('Avatar color')).toBeVisible()
    await expect(c.queryByText('Profile picture')).toBeNull()
    navigate('/settings/workspace')
    await c.findByRole('heading', { level: 1, name: 'Workspace' })
    await expect(c.getByText('Logo')).toBeVisible()
    await expect(c.queryByText(/Recommended size/)).toBeNull()
  },
}
export const Settings: Story = { ...page('/settings/workspace'), name: 'Workspace' }

const workspaceWithZone = (timeZone: string): Story => ({
  beforeEach: () => {
    reset()
    update(s => ({
      session: { ...s.session, signedIn: true },
      settings: { ...s.settings, workspace: { ...s.settings.workspace, timeZone } },
    }))
  },
  render: () => <Workspace openDelete={false} local={false} />,
  play: async ({ canvasElement }) => {
    const description = timeZone
      ? 'Used for due dates on Home and Legan notifications, unless overridden in Bot settings.'
      : 'No time zone set. Due dates default to UTC.'
    await expect(await within(canvasElement).findByText(description)).toBeVisible()
  },
})

export const WorkspaceTimeZone = workspaceWithZone('America/New_York')
export const WorkspaceTimeZoneUnset = workspaceWithZone('')
export const WorkspaceTimeZoneOldLabel = workspaceWithZone('Ho Chi Minh City (GMT+7)')
export const WorkspaceTimeZoneAt320: Story = {
  ...inFrame('pages--workspace-time-zone-old-label', 320, 'Workspace time zone at 320'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--workspace-time-zone-old-label', (found: Document) => found.body.textContent!.includes('Asia/Ho Chi Minh'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

const asRole = (role: 'Owner' | 'Admin' | 'Member') => () => update(s => ({ workspace: { ...s.workspace, role, isShared: true } }))
const oldAddresses = (role: 'Owner' | 'Admin' | 'Member'): Story => ({
  ...page('/settings/preferences', { setup: asRole(role) }),
  name: `Old addresses of Members and Teams, as ${role === 'Owner' ? 'the Owner' : `an ${role}`}`,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const person = getState().people.find(p => p.id !== getState().session.me)!
    const team = getState().teams.find(t => !t.archived && t.members?.includes(getState().session.me))!
    for (const [from, to, shows] of [
      ['/settings/members', '/members', () => c.findByRole('table', { name: 'Members' })],
      [`/settings/members/${person.id}`, `/person/${person.id}`, () => c.findByRole('heading', { level: 1, name: person.name })],
      ['/settings/teams', '/teams', () => c.findByRole('table', { name: 'Teams' })],
      [`/settings/teams/${team.id}`, `/settings/teams/${team.id}`, () => c.findByRole('heading', { level: 1, name: team.name })],
    ] as const) {
      navigate(from)
      await waitFor(() => expect(getRoute().path, from).toBe(to))
      await expect(await shows()).toBeVisible()
    }
    navigate('/settings/preferences')
    const nav = within(await c.findByRole('navigation', { name: 'Settings sections' }))
    await userEvent.click(nav.getByRole('link', { name: 'Members' }))
    await waitFor(() => expect(getRoute().path).toBe('/members'))
  },
})
export const SettingsOldAddressesOwner: Story = oldAddresses('Owner')
export const SettingsOldAddressesAdmin: Story = oldAddresses('Admin')
export const SettingsOldAddressesMember: Story = oldAddresses('Member')
export const SettingsGroups: Story = {
  ...page('/settings/preferences'),
  name: 'Four groups: My account, Workspace, Office and Factory',
  play: async ({ canvasElement }) => {
    const nav = await within(canvasElement).findByRole('navigation', { name: 'Settings sections' })
    await expect([...nav.querySelectorAll('.s-group')].map(g => g.textContent.trim())).toEqual(['My account', 'Workspace', 'Office', 'Factory'])
    const items = within(nav)
    await expect(items.getByRole('link', { name: 'Computers' })).toBeVisible()
    await expect(items.queryByRole('link', { name: 'Create a team' })).toBeNull()
  },
}
export const SettingsProjectStatuses: Story = {
  ...page('/settings/project-statuses'),
  name: 'Project statuses',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const card = await waitFor(() => { const el = canvasElement.querySelector<HTMLElement>('.s-statuses'); expect(el).not.toBeNull(); return el! })
    await expect(within(card).queryAllByRole('group')).toHaveLength(0)
    const rows = [...card.querySelectorAll('.s-strow')]
    await expect(rows.map(r => r.querySelector('.a')!.textContent)).toEqual(['Planned', 'In Progress', 'Paused', 'Completed', 'Canceled'])
    await expect(rows[2]!.querySelector('.b')).toHaveTextContent('Counts as in progress')
    const health = [...canvasElement.querySelectorAll('.setlist-label')].find(el => el.textContent.trim() === 'Project health')
    const edge = health!.getBoundingClientRect().left
    for (const row of rows) await expect(Math.abs(row.querySelector('.s-sttile')!.getBoundingClientRect().left - edge)).toBeLessThanOrEqual(1)
    await expect(c.queryByRole('button', { name: 'Open projects' })).toBeNull()
  },
}
export const SettingsSearch: Story = {
  ...page('/settings/preferences'),
  name: 'Search settings',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const search = await c.findByRole('textbox', { name: 'Search settings' })
    const nav = within(c.getByRole('navigation', { name: 'Settings sections' }))
    await userEvent.type(search, 'time zone')
    await expect(nav.getByRole('link', { name: 'Time zone' })).toBeVisible()
    await userEvent.clear(search)
    await userEvent.type(search, 'email')
    await expect(nav.getByRole('link', { name: 'Security' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Allowed email domains' })).toBeVisible()
    await userEvent.click(nav.getByRole('link', { name: 'Billing email' }))
    await expect(await c.findByRole('heading', { level: 1, name: 'Billing' })).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Search settings' })).toHaveValue('')
  },
}
export const SettingsFactory: Story = {
  ...page('/settings/preferences'),
  name: 'Software factory, found by search and turned off and on',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Search settings' }), 'blueprint')
    const nav = within(c.getByRole('navigation', { name: 'Settings sections' }))
    await userEvent.click(nav.getByRole('link', { name: 'Software factory' }))
    await expect(await c.findByRole('heading', { level: 1, name: 'Software factory' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Software factory' })).toHaveAttribute('aria-current', 'page')
    const toggle = c.getByRole('switch', { name: 'Enable software factory' })
    await expect(toggle).toBeChecked()
    await userEvent.click(toggle)
    await waitFor(() => expect(factoryOn(getState())).toBe(false))
    await userEvent.click(toggle)
    await waitFor(() => expect(factoryOn(getState())).toBe(true))
  },
}
const joinedWorkspace = () => update(s => ({
  workspaceInvites: false,
  workspace: { ...s.workspace, role: 'Member', isShared: true },
}))

export const SettingsDocumentsAsMember: Story = {
  ...page('/settings/documents', { setup: joinedWorkspace }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Allow export')).toBeVisible()
    await expect(c.queryByRole('switch', { name: 'Allow export' })).toBeNull()
  },
}

export const SettingsFactoryAsMember: Story = {
  ...page('/settings/factory', { setup: joinedWorkspace }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Only the workspace owner can manage Software factory settings.')).toBeVisible()
  },
}

export const SettingsTeam: Story = {
  ...page('/settings/teams/mkt'),
  name: 'Team',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { level: 1, name: 'Advisory' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Visibility: Workspace' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Private' }))
    await expect(await c.findByText('Only its members can open its issues and projects')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /^General/ }))
    const edit = await screen.findByRole('dialog', { name: 'Edit team' })
    await waitFor(() => expect(edit).toBeVisible())
    const d = within(edit)
    await expect(d.getByRole('textbox', { name: /^Team name/ })).toHaveValue('Advisory')
    const key = d.getByRole('textbox', { name: /^Identifier/ })
    await expect(key).toHaveValue(getState().teams.find(t => t.id === 'mkt')!.key)
    await userEvent.clear(key)
    await userEvent.type(key, getState().teams.find(t => t.id !== 'mkt')!.key)
    await userEvent.click(d.getByRole('button', { name: 'Save' }))
    await expect(await d.findByText(/is taken$/)).toBeVisible()
    await userEvent.clear(key)
    await userEvent.type(key, 'mkg')
    await userEvent.click(d.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit team' })).toBeNull())
    await expect(c.getByRole('button', { name: /^General/ })).toHaveTextContent('MKG')
  },
}
export const SettingsLabels: Story = { ...page('/settings/labels'), name: 'Labels' }
export const SettingsNewLabelGroup: Story = {
  ...page('/settings/labels'),
  name: 'New label group',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New group' }))
    const dialog = await screen.findByRole('dialog', { name: 'New group' })
    await waitFor(() => expect(dialog).toBeVisible())
    const d = within(dialog)
    await expect(d.getByRole('textbox', { name: /Group name/ })).not.toHaveAccessibleDescription()
  },
}
export const SettingsTemplates: Story = { ...page('/settings/templates'), name: 'Templates' }
export const SettingsDocumentTemplate: Story = { ...page('/settings/templates/cong-van'), name: 'Document template' }
export const SettingsDocumentTemplateChangedMeanwhile: Story = {
  ...page('/settings/templates/cong-van'),
  name: 'Document template, changed by someone else while open',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const stored = () => getState().documentTemplates.find(t => t.id === 'cong-van')!
    const opened = stored()
    const name = await c.findByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Mine')
    await userEvent.clear(c.getByRole('textbox', { name: 'Field 1 name' }))
    await userEvent.type(c.getByRole('textbox', { name: 'Field 1 name' }), 'My field')
    const theirField = { id: 'their-field', label: 'Their field', required: true }
    const theirs = { summary: 'Their description', format: { ...opened.format, size: 17 }, fields: [...opened.fields!, theirField], blocks: [{ id: 'theirs', type: 'p' as const, text: 'Their outline' }] }
    update(s => ({ documentTemplates: s.documentTemplates.map(t => (t.id === opened.id ? { ...t, ...theirs } : t)) }))
    await userEvent.click(c.getByRole('button', { name: 'Save template' }))
    await waitFor(() => expect(stored().name).toBe('Mine'))
    const [first, ...others] = opened.fields!
    await expect(stored()).toEqual({ ...opened, ...theirs, name: 'Mine', fields: [{ ...first, label: 'My field' }, ...others, theirField] })
  },
}
export const SettingsMemberChangedMeanwhile: Story = {
  ...page('/members'),
  name: 'Member’s teams, changed by someone else while open',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const { people, teams, session } = getState()
    const person = people.find(p => p.role === 'Member' && p.id !== session.me)!
    const [mine, theirs] = teams.filter(t => !t.archived && t.lead !== person.id && !t.members?.includes(person.id))
    const team = (id: string) => getState().teams.find(t => t.id === id)!
    navigate(`/person/${person.id}`)
    const toggle = await c.findByRole('switch', { name: `Member of ${mine!.name}` })
    update(s => ({
      people: s.people.map(p => (p.id === person.id ? { ...p, role: 'Admin' as const } : p)),
      teams: s.teams.map(t => (t.id === theirs!.id ? { ...t, members: [...(t.members ?? []), person.id] } : t)),
    }))
    await userEvent.click(toggle)
    await waitFor(() => expect(team(mine!.id).members).toContain(person.id))
    await expect(team(theirs!.id).members).toContain(person.id)
    await expect(getState().people.find(p => p.id === person.id)!.role).toBe('Admin')
    await expect(await c.findByText('Can invite people, change roles, remove members and manage teams.')).toBeVisible()
  },
}
export const SettingsImport: Story = { ...page('/settings/import'), name: 'Import' }
const showImportError = async (canvasElement: HTMLElement) => {
  const card = within(await within(canvasElement).findByRole('region', { name: 'Import from' }))
  const input = card.getByLabelText('Choose a CSV file')
  const choose = card.getByRole('button', { name: 'Choose file' })
  await expect(choose).not.toHaveAttribute('aria-describedby')
  await userEvent.upload(input, new File([new Uint8Array([0xea])], 'bad.csv', { type: 'text/csv' }))
  const error = await card.findByRole('alert')
  await expect(error).toBeVisible()
  await expect(error).toHaveTextContent(/Legan can’t read the letters.*CSV UTF-8.*choose the new file[.]$/)
  await expect(choose).toHaveAttribute('aria-describedby', error.id)
  await expect(screen.queryByRole('button', { name: 'Dismiss notification' })).toBeNull()
  return input
}

export const SettingsImportEncodingError: Story = {
  ...page('/settings/import'),
  name: 'Import, the file has unreadable letters',
  play: async ({ canvasElement }) => { await showImportError(canvasElement) },
}

export const SettingsImportRetry: Story = {
  ...page('/settings/import'),
  name: 'Import, choosing a readable file clears the error',
  play: async ({ canvasElement }) => {
    const input = await showImportError(canvasElement)
    const blocked = new File(['Title'], 'blocked.csv', { type: 'text/csv' })
    blocked.arrayBuffer = async () => { throw new Error('Mock browser detail') }
    await userEvent.upload(input, blocked)
    await expect(await within(canvasElement).findByText('Legan couldn’t open this file. Choose it again.')).toHaveAttribute('role', 'alert')
    await expect(screen.queryByText(/Mock browser detail/)).toBeNull()
    await expect(screen.queryByRole('button', { name: 'Dismiss notification' })).toBeNull()
    await userEvent.upload(input, new File(['Title,Team\nWrite a brief,ADV'], 'good.csv', { type: 'text/csv' }))
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'Start import' })
    await expect(c.queryByRole('alert')).toBeNull()
  },
}

export const SettingsImportRowNumbers: Story = {
  ...page('/settings/import'),
  name: 'Import, a skipped row has its number from the spreadsheet, empty rows counted',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.upload(await c.findByLabelText('Choose a CSV file'), new File(['\nTitle,Team\n\nWrite a brief,NONE\n,ADV'], 'briefs.csv', { type: 'text/csv' }))
    await userEvent.click(await c.findByRole('button', { name: 'Review skipped rows' }))
    await c.findByText('Unknown team')
    await expect([...canvasElement.querySelectorAll('.s-rrow')].map(row => row.textContent)).toEqual(['4Write a briefUnknown team', '5UntitledMissing title'])
  },
}

export const SettingsImportCreationDates: Story = {
  ...page('/settings/import/map', {
    setup: () => {
      update(s => ({
        importDraft: {
          file: 'client-tasks.csv', source: 'CSV file', headers: ['Title', 'Owner', 'Created at', 'Due date'],
          rows: [
            ['Draft the engagement letter', s.session.me, '2026-11-03', '2027-01-15'],
            ['Review the lease terms', s.session.me, '2026-11-04T08:15:00Z', '2027-01-22'],
            ['Send the January invoices', s.session.me, '03/Nov/26 2:15 PM', '2027-01-29'],
          ],
        },
      }))
    },
  }),
  name: 'Map columns, a creation date Legan can’t read',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('button', { name: 'Field for Created at: Creation date' })).toBeVisible()
    await expect(c.getByText('Ready to import')).toBeVisible()
    await expect(c.getByText('We’ll import 3 private issues. 1 of the issues will have no creation date, because Legan can’t read the date in the file. Write it as YYYY-MM-DD.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Start import' })).toBeEnabled()
  },
}
export const SettingsBilling: Story = { ...page('/settings/billing'), name: 'Billing' }
export const SettingsTemplatesEmpty: Story = { ...page('/settings/templates', { fresh: true }), name: 'No templates' }
export const SettingsAuditSearch: Story = {
  ...page('/settings/audit'),
  name: 'Search the audit log by issue title',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const search = await c.findByRole('textbox', { name: 'Search the audit log' })
    await userEvent.type(search, '1042')
    await c.findByText('Prepared the invoice reminder')
    await expect(c.queryByText('Linked the kickoff notes')).not.toBeInTheDocument()
    update(s => ({ issues: s.issues.map(i => i.id === 'FIN-32' ? { ...i, title: 'Revised invoice' } : i) }))
    await c.findByText('No events match')
    await userEvent.clear(search)
    await userEvent.type(search, 'revised invoice')
    await c.findByText('Prepared the invoice reminder')
    await userEvent.clear(search)
    await userEvent.type(search, 'Nora')
    await c.findByText('No events match')
    update(s => ({ people: s.people.map(p => p.id === 'hp' ? { ...p, name: 'Nora' } : p) }))
    await c.findByText('Approved invoice reminder and sent')
    await userEvent.clear(search)
    await userEvent.type(search, 'uyen t')
    await c.findByText('No events match')
    update(s => ({ people: s.people.map(p => p.id === 'hp' ? { ...p, name: 'Trần Uyên Thảo' } : p) }))
    await c.findByText('Approved invoice reminder and sent')
  },
}
export const SettingsAuditByAgent: Story = {
  ...page('/settings/audit', { setup: () => update(s => ({
    auditLog: [
      { id: 'by-agent', date: 'Jan 15', time: '10:42 AM', actor: 'mv', agent: { id: 'grant-1', name: 'Claude' }, event: 'Changed the due date', issue: 'ADV-1' },
      { id: 'by-long', date: 'Jan 15', time: '10:41 AM', actor: 'hp', agent: { id: 'grant-2', name: 'Assistant for the whole finance department of Northwind Industries' }, event: 'Added a comment', issue: 'ADV-1' },
      ...s.auditLog,
    ],
  })) }),
  name: 'Audit log, entries written by an agent for a person',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Changed the due date')
    const people = getState().people
    const [mine, theirs] = ['mv', 'hp'].map(id => people.find(p => p.id === id)!.name)
    await expect(canvasElement.querySelectorAll('.s-audit-row .who')[0]).toHaveTextContent(`Claude for ${mine}`)
    await expect(canvasElement.querySelectorAll('.s-audit-row .who')[1]).toHaveTextContent(`Assistant for the whole finance department of Northwind Industries for ${theirs}`)
    const shown = canvasElement.querySelectorAll('.s-audit-row .who > span:last-child')[1]!
    await expect(shown.scrollWidth, 'the person shows whole beside a long name').toBeLessThanOrEqual(shown.clientWidth)
    const search = c.getByRole('textbox', { name: 'Search the audit log' })
    await userEvent.type(search, 'claude for')
    await waitFor(() => expect(c.queryByText('Added a comment')).toBeNull())
    await expect(c.getByText('Changed the due date')).toBeVisible()
    await userEvent.clear(search)
    await userEvent.click(c.getByRole('button', { name: 'Filter by actor: All actors' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: `Claude for ${mine}` }))
    await waitFor(() => expect(canvasElement.querySelectorAll('.s-audit-row')).toHaveLength(1))
    const saved = spyOn(URL, 'createObjectURL')
    await userEvent.click(c.getByRole('button', { name: 'Export CSV' }))
    const file = saved.mock.calls[0]![0] as Blob
    saved.mockRestore()
    await expect(await file.text(), 'the export names the agent and the person').toContain(`"Jan 15","10:42 AM","Claude for ${mine}","Changed the due date"`)
  },
}
export const SettingsAuditEmpty: Story = { ...page('/settings/audit', { fresh: true }), name: 'Empty audit log' }

export const SettingsThisComputer: Story = { ...page('/router'), name: 'This computer' }
export const SettingsComputerCodexSandbox: Story = {
  ...page('/router', { setup: () => demoState('codex_sandbox') }),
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

const seen = '2027-01-15T09:12:00.000Z'
const STUDIO: Computer = {
  id: 'mach_studio', name: 'Studio Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: seen, runnerVersion: '0.3.0', updateAvailable: false,
  repos: [{ key: 'github.com/kestrel/client-portal', name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [{ name: 'npm test', command: 'npm test' }] }], commands: true, proxy: null,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const THINKPAD: Computer = {
  id: 'mach_thinkpad', name: 'ThinkPad', os: 'Ubuntu 24.04', status: 'offline', lastSeenAt: seen, runnerVersion: '0.1.0', updateAvailable: true,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'signed_out' }],
}

export const SettingsComputers: Story = {
  ...page('/router', { setup: () => update({ computers: [STUDIO, THINKPAD] }) }),
  name: 'Computers',
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    await expect(await c.findByRole('heading', { level: 1, name: 'Sign in on Studio Mac' })).toBeVisible()
    const studio = within(c.getByText('Studio Mac', { selector: '.setlist-label' }).closest<HTMLElement>('.setlist-row')!)
    await expect(studio.getByText('Online')).toBeVisible()
    await expect(c.getByRole('link', { name: /^ThinkPad/ })).toHaveAttribute('href', expect.stringMatching(/\/router\/computer\/mach_thinkpad$/))
  },
}
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
export const SettingsComputersOffline: Story = {
  ...page('/router', { setup: () => update({ computers: [{ ...THINKPAD, lastSeenAt: minutesAgo(2) }] }) }),
  name: 'Computers, one offline',
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    const row = within((await c.findByText('ThinkPad', { selector: '.setlist-label' })).closest<HTMLElement>('.setlist-row')!)
    await expect(row.getByText('Offline')).toBeVisible()
    await expect(row.getByText('Last seen 2 minutes ago.')).toBeVisible()
    await expect(row.queryByRole('button', { name: /Add computer/ })).toBeNull()
  },
}
export const SettingsComputersCodexMissing: Story = {
  ...page('/router/models', { setup: () => update({ computers: [{ ...STUDIO, agents: [STUDIO.agents[0]!] }] }) }),
  name: 'Computers, no computer has Codex',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('No computer has Codex yet.')).toBeVisible()
    await expect(c.getByRole('button', { name: /^Codex model/ }).closest('[aria-disabled="true"]')).not.toBeNull()
    await expect(c.getByRole('button', { name: /^Claude Code model/ }).closest('[aria-disabled="true"]')).toBeNull()
    await expect(c.getByRole('button', { name: /^Codex model/ })).toBeDisabled()
    await expect(c.getByRole('button', { name: /^Claude Code model/ })).toBeEnabled()
    navigate('/router/computer/mach_studio')
    const codex = within(within(await c.findByRole('region', { name: 'What it can run' })).getByText('Codex', { selector: '.setlist-label' }).closest<HTMLElement>('.setlist-row')!)
    await expect(codex.getByText('Not installed')).toBeVisible()
    await expect(codex.getByRole('link', { name: 'How to install Codex' })).toHaveAttribute('href', 'https://learn.chatgpt.com/docs/codex/cli')
  },
}
export const SettingsComputersCodexOutdated: Story = {
  ...page('/router/computer/mach_studio', { setup: () => update({ computers: [{ ...STUDIO, agents: [STUDIO.agents[0]!, { id: 'codex', name: 'Codex', version: '0.78.0', model: null, problem: 'outdated' }] }] }) }),
  name: 'One computer, Codex is too old',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = within((await c.findByText('Codex')).closest<HTMLElement>('.setlist-row')!)
    await expect(row.getByText('Needs an update')).toBeVisible()
    await expect(row.getByText(/Codex needs an update\. On that computer, run:/)).toBeVisible()
    const command = row.getByRole('button', { name: 'Copy npm install -g @openai/codex@latest' })
    await expect(command).toBeVisible()
    const words = document.createRange()
    words.selectNodeContents(row.getByText(/Codex needs an update/).firstChild!)
    await expect(command.getBoundingClientRect().top).toBeGreaterThanOrEqual(words.getBoundingClientRect().bottom)
  },
}
export const SettingsComputersEmpty: Story = {
  ...page('/router/models', { setup: () => update({ computers: [] }) }),
  name: 'Models and permissions, no computer yet',
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    await expect(await c.findByText('Add a computer to choose its agent and models.')).toBeVisible()
    await expect(c.getByRole('button', { name: /^Default agent/ })).toBeDisabled()
    await expect(c.getByRole('button', { name: /^Codex model/ })).toBeDisabled()
    await expect(c.getByRole('button', { name: 'Add computer' })).toBeEnabled()
    await expect(c.getByRole('region', { name: 'What Legan may do' })).toBeVisible()
  },
}

const pairingCode = async () => ({ code: 'ABCD2345', expiresAt: new Date(Date.now() + 600_000).toISOString(), commands: { unix: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=ABCD2345 bash', windows: "$env:LEGAN_CODE='ABCD2345'; irm https://legan.app/install.ps1 | iex" } })
function WithPairing({ Story }: { Story: Parameters<Decorator>[0] }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const machines = api().machines
    const before = machines.pairingCode
    machines.pairingCode = pairingCode
    setReady(true)
    return () => { machines.pairingCode = before }
  }, [])
  return ready && <Story />
}
const withPairing: Decorator = Story => <WithPairing Story={Story} />

export const SettingsAddComputerOnClose: Story = {
  ...page('/router', { setup: () => update({ computers: [] }) }),
  name: 'Add computer runs onClose once after it closes',
  decorators: [Story => <><Story /><Input aria-label="Draft" /></>, withPairing],
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    const trigger = await c.findByRole('button', { name: 'Add computer' })
    const draft = () => screen.getByRole('textbox', { name: 'Draft' })
    let closed = 0
    const round = async (shut: (dialog: ReturnType<typeof within>) => Promise<unknown>, expected: number) => {
      trigger.focus()
      openAddComputer({ onClose: () => { closed += 1; draft().focus() } })
      const box = await screen.findByRole('dialog', { name: 'Add computer' })
      await waitFor(() => expect(box).toBeVisible())
      await expect(closed).toBe(expected - 1)
      await shut(within(box))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add computer' })).toBeNull())
      await waitFor(() => expect(closed).toBe(expected))
      await new Promise(done => setTimeout(done, 300))
      await expect(closed).toBe(expected)
      await expect(draft()).toHaveFocus()
    }
    await round(dialog => userEvent.click(dialog.getByRole('button', { name: 'Close' })), 1)
    await round(() => userEvent.keyboard('{Escape}'), 2)
    await round(async dialog => {
      update({ computers: [{ id: 'mach_new', name: 'New Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: new Date().toISOString(), runnerVersion: '0.2.0', updateAvailable: false, agents: [] }] })
      await userEvent.click(await dialog.findByRole('button', { name: 'Done' }))
    }, 3)
  },
}

export const SettingsEmail: Story = {
  ...page('/bot/email'),
  name: 'Email',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const held = await c.findByRole('region', { name: 'Held mail' })
    const rows = held.querySelectorAll('.setlist-row')
    await expect(rows).toHaveLength(3)
    const rule = within(await c.findByRole('region', { name: 'Rules' })).getByText('Sender is not on your allowed list').closest('.setlist-row')
    await waitFor(() => {
      rule!.scrollIntoView({ block: 'end' })
      expect(rule!.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
      expect(rows[0]!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    })
  },
}
export const SettingsEmailConnect: Story = {
  ...page('/bot/email', { fresh: true }),
  name: 'Email, connect and add a sender',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect' }))
    const senders = within(await c.findByRole('region', { name: 'Allowed senders' }))
    const addSender = async () => {
      await userEvent.click(senders.getByRole('button', { name: 'Add' }))
      const dialog = await screen.findByRole('dialog', { name: 'Add a sender' })
      await waitFor(() => expect(dialog).toBeVisible())
      return within(dialog).getByRole('textbox', { name: 'Sender email' })
    }
    await userEvent.type(await addSender(), 'lan@kestrel.example{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a sender' })).toBeNull())
    await expect(senders.getByText('lan@kestrel.example')).toBeVisible()
    const pendingRow = senders.getByText('lan@kestrel.example').closest<HTMLElement>('.setlist-row')!
    await expect(pendingRow).toHaveTextContent('Waiting for the email from this address. Send one email from it to task@in.legan.app.')
    await expect(within(pendingRow).getByText('task@in.legan.app').tagName).toBe('STRONG')
    const signIn = getState().people.find(p => p.id === getState().session.me)!.email!
    await expect(senders.getByText(signIn).closest('.setlist-row')).not.toHaveTextContent('Waiting for the email')
    const again = await addSender()
    await userEvent.type(again, `${signIn}{Enter}`)
    await expect(again).toHaveAccessibleDescription('This address is already allowed.')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a sender' })).toBeNull())
    await userEvent.click(senders.getByRole('button', { name: 'Actions for lan@kestrel.example' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove sender' }))
    const question = await screen.findByRole('alertdialog', { name: 'Remove lan@kestrel.example?' })
    await expect(senders.getByText('lan@kestrel.example')).toBeInTheDocument()
    await userEvent.click(within(question).getByRole('button', { name: 'Remove sender' }))
    await waitFor(() => expect(senders.queryByText('lan@kestrel.example')).toBeNull())
    await waitFor(() => expect(senders.getByRole('button', { name: 'Add' })).toHaveFocus())
  },
}
export const SettingsEmailPendingSender: Story = {
  ...page('/bot/email', { fresh: true }),
  name: 'Email, a new sender waits for its email',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect' }))
    const senders = within(await c.findByRole('region', { name: 'Allowed senders' }))
    await userEvent.click(senders.getByRole('button', { name: 'Add' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add a sender' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Sender email' }), 'lan@kestrel.example{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a sender' })).toBeNull())
    await expect(senders.getByText('lan@kestrel.example')).toBeVisible()
    senders.getByText('lan@kestrel.example').closest('.setlist-row')!.scrollIntoView({ block: 'center' })
  },
}
const SHARED = 'task@in.legan.app'
const forwarding = async (c: ReturnType<typeof within>) => (await c.findByRole('button', { name: 'Copy address' })).closest('.setlist-row')!.querySelector('.s-val')!.textContent
const noOwnAddress = async (canvasElement: HTMLElement) => {
  await expect(canvasElement).not.toHaveTextContent(/get an address|your own address\b|your address/i)
}
export const SettingsEmailSectionHeads: Story = {
  ...page('/bot/email'),
  name: 'Email, a section head with an action and one without',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const senders = await c.findByRole('region', { name: 'Allowed senders' })
    await c.findByRole('region', { name: 'Held mail' })
    senders.scrollIntoView({ block: 'start' })
  },
}

const HEADS_ID = 'pages--settings-email-section-heads'
const sectionIn = (doc: Document, name: string) => doc.querySelector(`section[aria-label="${name}"]`)
const descFillsHead = (section: Element) => {
  const head = section.querySelector('.setlist-head')!
  const style = getComputedStyle(head)
  const content = head.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const width = section.querySelector('.setlist-desc')!.getBoundingClientRect().width
  expect(Math.abs(width - content) <= 1, `${section.getAttribute('aria-label')}: the description is ${width}px wide, the section's content is ${content}px`).toBe(true)
}

export const SettingsEmailSectionHeadsAt320: Story = {
  ...inFrame(HEADS_ID, 320, 'Email settings at 320'),
  name: 'Email settings at 320, a section description takes the full width under its title and action',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HEADS_ID, (d: Document) => sectionIn(d, 'Allowed senders')?.querySelector('.setlist-desc') && sectionIn(d, 'Held mail')?.querySelector('.setlist-desc'))
    const senders = sectionIn(doc, 'Allowed senders')!
    await waitFor(() => {
      descFillsHead(senders)
      descFillsHead(sectionIn(doc, 'Held mail')!)
      const title = senders.querySelector('.setlist-title')!.getBoundingClientRect()
      const add = senders.querySelector('.setlist-head-actions')!.getBoundingClientRect()
      expect(add.top < title.bottom && add.bottom > title.top, `Add sits at ${add.top}–${add.bottom}, the title at ${title.top}–${title.bottom}`).toBe(true)
    })
  },
}

const phraseLines = (doc: Document, note: Element, node: Node) => {
  const range = doc.createRange()
  range.selectNodeContents(node)
  const rects = [...range.getClientRects()].filter(r => r.width > 0)
  const first = rects.reduce((a, b) => (b.top < a.top - 1 || (Math.abs(b.top - a.top) <= 1 && b.left < a.left) ? b : a))
  return { lines: new Set(rects.map(r => Math.round(r.top))).size, left: first.left - note.getBoundingClientRect().left, top: first.top }
}
const heldPhrases = (doc: Document, note: Element) => {
  const walk = doc.createTreeWalker(note, NodeFilter.SHOW_TEXT)
  const out: Node[] = []
  for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.textContent!.trim() && !node.parentElement!.closest('.s-meta-gap')) out.push(node)
  return out
}
const HELD_ID = 'pages--settings-email-held-mail'
const spacedNote = (note: Element) => expect(note.textContent, 'the sender, time and reason read as separate words').toBe([...note.querySelectorAll('.ch-held-part')].map(part => part.textContent).join(' '))
export const SettingsEmailHeldMail: Story = {
  ...page('/bot/email'),
  name: 'Email, the Held mail rows',
  play: async ({ canvasElement }) => {
    const held = await within(canvasElement).findByRole('region', { name: 'Held mail' })
    held.scrollIntoView({ block: 'center' })
  },
}
const heldMetaWhole = (width: number, oneLine: boolean): Story => ({
  ...inFrame(HELD_ID, width, `Email settings at ${width}`),
  name: `Email at ${width}, a held mail row's sender, time and reason each stay whole${oneLine ? ' on one line' : ''}`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HELD_ID, (d: Document) => sectionIn(d, 'Held mail')?.querySelectorAll('.setlist-note').length === 3)
    await waitFor(() => {
      const notes = [...sectionIn(doc, 'Held mail')!.querySelectorAll('.setlist-note')]
      for (const note of notes) {
        spacedNote(note)
        const phrases = heldPhrases(doc, note).map(node => ({ text: node.textContent, ...phraseLines(doc, note, node) }))
        expect(phrases.map(p => p.text).join(' | ')).toMatch(/.+ \| .+ \| .+/)
        for (const p of phrases) expect(p.lines === 1 || Math.abs(p.left) <= 1, `"${p.text}" breaks over ${p.lines} lines starting ${p.left}px from the line start`).toBe(true)
        if (oneLine) expect(new Set(phrases.map(p => Math.round(p.top))).size, `${note.textContent} takes one line`).toBe(1)
      }
    })
  },
})
export const SettingsEmailHeldMetaAt320 = heldMetaWhole(320, false)
export const SettingsEmailHeldMetaAt390 = heldMetaWhole(390, false)
export const SettingsEmailHeldMetaAt1440 = heldMetaWhole(1440, true)

const LONG_HELD = 'delivered+northwind-accept1219b@mail.example.dev'
const NO_SENDER_NAME = null as unknown as string
const HELD_LONG_ID = 'pages--settings-email-held-long-sender'
export const SettingsEmailHeldLongSender: Story = {
  ...page('/bot/email', {
    setup: () => {
      update(s => ({ channelMessages: [{ id: 'held-long', channel: 'email', from: LONG_HELD, fromName: NO_SENDER_NAME, subject: 'Quarterly delivery report', text: '', attachments: [], receivedAt: '2026-12-16T07:30:00+07:00', routing: 'held', match: 'unknown_sender', issue: null }, ...s.channelMessages] }))
    },
  }),
  name: 'Email, a held mail row from a long sender address',
  play: async ({ canvasElement }) => {
    const held = await within(canvasElement).findByRole('region', { name: 'Held mail' })
    held.scrollIntoView({ block: 'center' })
  },
}
const linesOf = (doc: Document, el: Element) => {
  const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const nextText = (): Text | null => walk.nextNode() as Text | null
  const chars: { ch: string; top: number | null; left: number | null }[] = []
  for (let node = nextText(); node; node = nextText()) {
    for (let i = 0; i < node.length; i++) {
      const range = doc.createRange()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const rect = range.getClientRects()[0]
      chars.push({ ch: node.data[i]!, top: rect?.top ?? null, left: rect?.left ?? null })
    }
  }
  const breaks: { before: string; next: string; left: number }[] = []
  let last: number | null = null
  chars.forEach((c, i) => {
    if (c.top == null) return
    if (last != null && c.top > last + 2) breaks.push({ before: chars.slice(0, i).map(x => x.ch).join(''), next: c.ch, left: c.left! })
    last = c.top
  })
  return breaks
}
export const SettingsEmailHeldLongSenderAt320: Story = {
  ...inFrame(HELD_LONG_ID, 320, 'Email settings at 320, a long held sender'),
  name: 'Email at 320, a long held sender breaks only before + - _ . or after its @, and keeps its domain whole',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HELD_LONG_ID, (d: Document) => [...(sectionIn(d, 'Held mail')?.querySelectorAll('.ch-held-part') ?? [])].some(el => el.textContent === LONG_HELD))
    const part = [...sectionIn(doc, 'Held mail')!.querySelectorAll('.ch-held-part')].find(el => el.textContent === LONG_HELD)!
    const breaks = linesOf(doc, part)
    await expect(breaks.length, 'the held sender wraps at 320').toBeGreaterThan(0)
    for (const { before, next, left } of breaks) {
      await expect(before.endsWith('@') || '+-_./'.includes(next), `the held sender breaks after its @ or before a mark, not between "${before.slice(-12)}" and "${next}"`).toBe(true)
      await expect(before.length, 'the domain after the @ stays whole').toBeLessThanOrEqual(LONG_HELD.indexOf('@') + 1)
      await expect(Math.abs(left - part.getBoundingClientRect().left), `the line after "${before.slice(-12)}" starts at the sender's left edge`).toBeLessThanOrEqual(1)
    }
    spacedNote(part.closest('.setlist-note')!)
    const card = part.closest('.setlist-card')!
    await expect(card.scrollWidth, 'the held mail card does not scroll sideways').toBeLessThanOrEqual(card.clientWidth)
  },
}

export const SettingsEmailSharedAddress: Story = {
  ...page('/bot/email', { fresh: true }),
  name: 'Email connects to the shared address',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const connect = await c.findByRole('button', { name: 'Connect' })
    await noOwnAddress(canvasElement)
    await userEvent.click(connect)
    await expect(await forwarding(c)).toBe(SHARED)
    await noOwnAddress(canvasElement)
  },
}
export const SettingsEmailSharedAddressConnected: Story = {
  ...page('/bot/email'),
  name: 'Email connected shows the shared address',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await forwarding(c)).toBe(SHARED)
    await noOwnAddress(canvasElement)
  },
}
const LIVE_SENDERS = 'Add only your own addresses. Work from these runs on your AI plan. A new address works after you send one email from it.'
export const SettingsEmailSaysWhatLiveDoes: Story = {
  ...page('/bot/email', { setup: () => update(s => ({ channels: { ...s.channels, email: { ...s.channels.email, allowedSenders: [] } } })) }),
  name: 'Email says what live does with a stranger',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const senders = await c.findByRole('region', { name: 'Allowed senders' })
    await expect(senders).toHaveTextContent(LIVE_SENDERS)
    const stranger = getState().people.find(p => p.id === getState().session.me)!.email!
    await userEvent.click(c.getByRole('button', { name: 'Send test message' }))
    const heldList = await c.findByRole('region', { name: 'Held mail' })
    const held = within(heldList)
    for (const reason of ['Could not confirm it came from that address', 'Too large to read', 'Could not be read']) await expect(held.getByText(reason, { exact: false })).toBeVisible()
    await expect(heldList.querySelectorAll('.setlist-row')).toHaveLength(3)
    await expect(held.queryByText(stranger, { exact: false })).toBeNull()
    await expect(held.queryByText(/not on your allowed list|not allowed/i)).toBeNull()
    await expect(within(await c.findByRole('region', { name: 'Rules' })).getByText('Sender is not on your allowed list').closest('.setlist-row')).toHaveTextContent('Doesn’t become work. If it answers one of your threads, it waits in Held mail, where you can allow the sender.')
    await expect(held.queryByRole('button', { name: 'Send to Triage' })).toBeNull()
  },
}
export const SettingsEmailOldAddress: Story = {
  ...page('/settings/connections/email?from=mail'),
  name: 'Email, from its old address',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { level: 1, name: 'Email' })
    await expect(getRoute().raw).toBe('/bot/email?from=mail')
    await expect(c.getByRole('link', { name: 'Bot' })).toHaveAttribute('href', expect.stringMatching(/\/bot$/))
  },
}
export const SettingsTelegram: Story = { ...page('/bot/telegram'), name: 'Telegram' }
export const SettingsTelegramLink: Story = {
  ...page('/bot/telegram', { fresh: true }),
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
    await c.findByText('Connected')
    await expect(c.getAllByText(/@\w/)).toHaveLength(1)
    await c.findByRole('button', { name: 'Send test message' })
  },
}

export const SettingsPreferences: Story = {
  ...page('/settings/preferences'),
  name: 'Preferences',
  play: async ({ canvasElement }) => {
    const link = await within(canvasElement).findByRole('link', { name: 'See it at the old address' })
    await expect(link).toHaveAttribute('href', '//task.legan.app/app/unsent')
  },
}
export const SettingsNotifications: Story = {
  ...page('/settings/notifications'),
  name: 'Notifications',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('switch', { name: 'Agent needs you' })
    await expect(c.getByText('An agent asked a question, couldn’t finish or lost contact with your computer.')).toBeVisible()
    await expect(c.getByRole('switch', { name: 'Work finished' })).toBeVisible()
  },
}
export const SettingsGmail: Story = { ...page('/settings/connections/gmail'), name: 'Gmail' }
export const SettingsIntegrationsOneStyle: Story = {
  ...page('/settings/connections'),
  name: 'Integrations, one style',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const enabled = await c.findByRole('region', { name: 'Enabled' })
    const ready = c.getByRole('region', { name: 'Available' })
    const head = (region: Element) => region.querySelector('h2')
    await expect(head(enabled)).not.toBeNull()
    await expect(head(enabled)!.className).toBe(head(ready)!.className)
    const rows = (region: Element) => [...region.querySelectorAll<HTMLElement>('.setlist-card > *')]
    await expect(rows(enabled).length).toBeGreaterThan(0)
    await expect(new Set([...rows(enabled), ...rows(ready)].map(r => r.closest('.setlist-card')!.className)).size).toBe(1)
    for (const row of [...rows(enabled), ...rows(ready)]) {
      await expect(row.querySelector('.setlist-icon'), row.textContent).not.toBeNull()
      const text = row.querySelector('.setlist-note')!
      await expect(text.scrollWidth, row.textContent).toBeLessThanOrEqual(text.clientWidth + 1)
    }
    for (const row of rows(enabled)) {
      await expect(within(row).getAllByRole('button', { name: /^Actions for / }), row.textContent).toHaveLength(1)
      await expect(row.matches('a, [role="link"]') || row.querySelector('a'), row.textContent).toBeFalsy()
    }
    const marks = rows(ready).map(row => row.querySelector('.setlist-icon')!.innerHTML)
    await expect(new Set(marks).size).toBe(marks.length)
    const attention = c.getByRole('region', { name: 'Needs attention' })
    const alert = rows(attention)[0]!
    const edge = (el: Element) => el.getBoundingClientRect().left
    await expect(alert.querySelector('.setlist-icon')).not.toBeNull()
    await expect(Math.abs(edge(alert.querySelector('.setlist-icon')!) - edge(rows(enabled)[0]!.querySelector('.setlist-icon')!))).toBeLessThanOrEqual(1)
  },
}

export const SettingsLabelIsTitle: Story = {
  ...page('/settings'),
  name: 'Nav label is the page title',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const nav = within(await c.findByRole('navigation', { name: 'Settings sections' }))
    const labels = nav.getAllByRole('link').filter(a => a.getAttribute('href')!.includes('/settings')).map(a => a.textContent.trim())
    for (const label of labels) {
      await userEvent.click(nav.getByRole('link', { name: label }))
      await waitFor(() => expect(nav.getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page'))
      const title = (await c.findByRole('heading', { level: 1 })).textContent.trim().toLowerCase()
      await expect(title.endsWith(label.toLowerCase()), `${label} opens ${title}`).toBe(true)
    }
  },
}

export const SettingsNavFooter: Story = {
  ...page('/settings/notifications'),
  name: 'Nav scrolls above its footer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const nav = await c.findByRole('navigation', { name: 'Settings sections' })
    const help = c.getByRole('button', { name: 'Help' })
    const fade = parseFloat(getComputedStyle(nav, '::after').height)
    await expect(fade).toBeGreaterThan(0)
    await expect(help.getBoundingClientRect().top).toBeGreaterThanOrEqual(nav.getBoundingClientRect().bottom)
    await expect(getComputedStyle(nav).paddingBottom).toBe('0px')
    const current = nav.querySelector('[aria-current=page]')!.getBoundingClientRect()
    await expect(current.bottom).toBeLessThanOrEqual(nav.getBoundingClientRect().bottom - fade)
    nav.scrollTop = nav.scrollHeight
    const last = [...nav.querySelectorAll('.s-item')].at(-1)!
    await waitFor(() => expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(nav.getBoundingClientRect().bottom - fade / 2))
  },
}

export const SettingsPageFrame: Story = {
  ...page('/settings/workspace'),
  name: 'One page frame',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const left = (el: Element) => Math.round(el.getBoundingClientRect().left)
    const titleLeft = async (name: string) => left(await c.findByRole('heading', { level: 1, name }))
    const column = await titleLeft('Workspace')
    const pages: [string, string, string?][] = [
      ['/settings/labels', 'Issue labels', 'Filter by name…'],
      ['/settings/templates', 'Templates'],
      ['/settings/connections', 'Integrations'],
    ]
    for (const [path, name, filter] of pages) {
      navigate(path)
      await expect(await titleLeft(name)).toBe(column)
      const near = (a: number, b: number, what: string) => expect(Math.abs(a - b), `${path}: ${what} at ${a}, title at ${b}`).toBeLessThanOrEqual(1)
      if (filter) await near(left(c.getByRole('textbox', { name: filter }).closest('.s-tools')!.firstElementChild!), column, 'toolbar')
      const actions = canvasElement.querySelector('.setlist-page-actions')
      for (const table of canvasElement.querySelectorAll('.s-table')) {
        const head = table.querySelector('thead .dtable-th:first-child :is(.dtable-sort, .dtable-label)')!
        await near(head.getBoundingClientRect().left, column, 'first column text')
        const band = table.querySelector('.list-head')
        const row = table.querySelector('.dtable-row')
        if (band && row) {
          await near(band.getBoundingClientRect().left, row.getBoundingClientRect().left, 'band edge vs row edge')
          await near(band.getBoundingClientRect().right, row.getBoundingClientRect().right, 'band right vs row right')
          if (actions) await near(band.getBoundingClientRect().right, actions.getBoundingClientRect().right, 'band right vs header buttons')
        }
      }
      for (const cell of canvasElement.querySelectorAll('.s-table .dtable-td:not(:first-child):not(:has(.s-cell-desc))')) {
        for (const el of [cell, ...cell.querySelectorAll('*:not(.s-clip):not(.s-clip *)')].filter(x => x.clientWidth > 0 && !x.closest('.dtable-more'))) await expect(el.scrollWidth, `${path}: ${el.textContent}`).toBeLessThanOrEqual(el.clientWidth + 1)
      }
      for (const more of canvasElement.querySelectorAll('.s-table .dtable-more')) {
        const text = [...more.closest('.dtable-td')!.childNodes].find(n => n !== more)
        if (!text) continue
        const range = document.createRange(); range.selectNodeContents(text)
        await expect(more.getBoundingClientRect().left - range.getBoundingClientRect().right, `${path}: gap before the row menu`).toBeGreaterThanOrEqual(8)
      }
      for (const clip of canvasElement.querySelectorAll('.s-table .s-clip')) await expect(clip).toHaveAttribute('tabindex', '0')
    }
  },
}

export const SettingsOneMembersTable: Story = {
  ...page('/members'),
  name: 'One Members table',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const read = async () => {
      const table = within(await c.findByRole('table', { name: 'Members' }))
      const legan = table.getByRole('link', { name: /^Legan/ }).closest('tr')!
      return {
        headers: table.getAllByRole('columnheader').map(h => h.textContent.trim()).filter(Boolean),
        groups: [...canvasElement.querySelectorAll('.list-head')].map(g => g.textContent.replace(/\d+/g, '').trim()),
        legan: within(legan).getByText('Agent') && 'Agent',
        filter: c.getByRole('button', { name: /^Filter by role/ }).getAttribute('aria-label') ?? c.getByRole('button', { name: /^Filter by role/ }).textContent,
        application: c.queryAllByText(/Application/).length,
      }
    }
    const sidebar = await read()
    await expect(sidebar.groups).toContain('Agents')
    await expect(sidebar.application).toBe(0)
    navigate('/settings/members')
    await waitFor(() => expect(getRoute().path).toBe('/members'))
    await expect(await read()).toEqual(sidebar)
  },
}

export const SettingsTemplateKinds: Story = {
  ...page('/settings/templates'),
  name: 'Templates, one kind at a time',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const kinds = within(await c.findByRole('radiogroup', { name: 'Template kind' }))
    await expect(c.getAllByRole('table')).toHaveLength(1)
    await userEvent.click(kinds.getByRole('radio', { name: 'Document' }))
    await expect(c.getAllByRole('table')).toHaveLength(1)
    await expect(c.getByRole('columnheader', { name: 'Standard' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'New template' }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Document template' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}
export const SettingsTemplateKindsEmpty: Story = {
  ...page('/settings/templates', { fresh: true }),
  name: 'Templates, none of a kind',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('radiogroup', { name: 'Template kind' })
    await expect(c.getAllByRole('button', { name: /template/i })).toHaveLength(1)
  },
}

const elementOf = (node: Node): Element => node as Element
const looseText = (root: Element) => [...root.childNodes].flatMap(n => n.nodeType === 3 ? [n] : n.nodeType === 1 && !elementOf(n).matches('.setlist-page-head, .setlist-head, .setlist-card, .dtable, table, input, .empty-state, .s-tools, h1, h2') ? [n] : []).filter(n => n.textContent!.trim())

export const SettingsFactsInPlace: Story = {
  ...page('/settings/import'),
  name: 'Facts sit in a row or the header',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.upload(await c.findByLabelText('Choose a CSV file'), new File(['Title,Team\nWrite a brief,ADV'], 'brief.csv', { type: 'text/csv' }))
    await userEvent.click(await c.findByRole('button', { name: 'Start import' }))
    const last = await c.findByRole('region', { name: 'Last import' })
    await expect(looseText(last).map(n => n.textContent)).toEqual([])
    await expect(within(last).queryByText(/Agents can’t read/)).toBeNull()
  },
}

export const SettingsSubPageBackLink: Story = {
  ...page('/settings/workspace'),
  name: 'Every sub-page has one back link',
  play: async ({ canvasElement }) => {
    update({ computers: [STUDIO] })
    const { teams } = getState()
    const spot = (el: Element) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)] }
    let first: number[] | undefined, prev: Element | undefined
    const pages: [string, string, string][] = [
      [`/settings/teams/${teams[0]!.id}`, 'Teams', '/teams'],
      ['/settings/templates/new?type=issue', 'Templates', '/settings/templates'],
      ['/settings/templates/new?type=document', 'Templates', '/settings/templates?kind=document'],
      ['/settings/templates/missing', 'Templates', '/settings/templates'],
      ['/settings/connections/gmail', 'Integrations', '/settings/connections'],
      ['/settings/import/results', 'Import', '/settings/import'],
    ]
    for (const [path, label, to] of pages) {
      navigate(path)
      const back = await waitFor(() => {
        const links = [...canvasElement.querySelectorAll('.s-panel a.s-backlink')].filter(a => a.closest('.s-page') && a.textContent.trim() === label)
        expect(links, path).toHaveLength(1)
        expect(links[0]).not.toBe(prev)
        return links[0]!
      })
      prev = back
      await expect(back.getAttribute('href')!.endsWith(to), path).toBe(true)
      await expect(within(back.closest('.s-page')!).queryByRole('button', { name: /^(Back to|Go to)/ }), path).toBeNull()
      first ??= spot(back)
      await expect(spot(back), path).toEqual(first)
      const title = back.closest('.s-page')!.querySelector('h1')
      const edge = back.closest('.s-page')!.querySelector('.setlist-page-head')?.firstElementChild
      if (title && edge) {
        await expect(Math.abs(back.getBoundingClientRect().left - edge.getBoundingClientRect().left), `${path}: crumb on the title's edge`).toBeLessThanOrEqual(1)
        await expect(back.getBoundingClientRect().bottom, `${path}: crumb above the title`).toBeLessThanOrEqual(edge.getBoundingClientRect().top)
        for (const field of back.closest('.s-page')!.querySelectorAll('.s-form > .grp > :is(input, .input, .pinput)')) await expect(Math.abs(field.getBoundingClientRect().left - edge.getBoundingClientRect().left), `${path}: field on the title's edge`).toBeLessThanOrEqual(1)
      }
    }
  },
}

export const SettingsChannelSaysOnce: Story = {
  ...page('/bot/email', { fresh: true }),
  name: 'Email says each thing once',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect' }))
    const address = (await c.findByRole('button', { name: 'Copy address' })).closest('.setlist-row')!.querySelector('.s-val')!.textContent
    await expect(c.getAllByText(address)).toHaveLength(1)
    await expect(canvasElement.querySelectorAll('.setlist-card a.setlist-row')).toHaveLength(0)
  },
}

const oneShortLine = async (canvasElement: HTMLElement, path: string) => {
  const empty = await waitFor(() => { const el = canvasElement.querySelector('.empty'); expect(el, path).not.toBeNull(); return el! })
  await expect(empty.querySelector('.empty-title'), path).not.toBeNull()
  const lines = [...empty.querySelectorAll('.empty-text')]
  await expect(lines.length, path).toBeLessThanOrEqual(1)
  for (const line of lines) await expect(line.textContent.length, path).toBeLessThanOrEqual(60)
  await expect(empty.querySelectorAll('button, a.btn').length, path).toBeLessThanOrEqual(1)
  const head = new Set([...canvasElement.querySelectorAll('.setlist-page-head button, .setlist-page-head a.btn')].map(b => b.textContent.trim()))
  for (const b of empty.querySelectorAll('button, a.btn')) await expect(head.has(b.textContent.trim()), `${path}: ${b.textContent} is already in the header`).toBe(false)
}

export const SettingsEmptyLabels: Story = {
  ...page('/settings/labels', { setup: () => update(() => ({ labels: [], labelGroups: [] })) }),
  name: 'Empty state, labels',
  play: async ({ canvasElement }) => oneShortLine(canvasElement, '/settings/labels'),
}

export const SettingsEmptyAudit: Story = {
  ...page('/settings/audit', { setup: () => update(() => ({ auditLog: [] })) }),
  name: 'Empty state, audit log',
  play: async ({ canvasElement }) => oneShortLine(canvasElement, '/settings/audit'),
}

export const SettingsOverviewCards: Story = {
  ...page('/settings'), name: 'Settings overview cards fill the row',
  play: async ({ canvasElement }) => {
    const stats = await waitFor(() => { const el = canvasElement.querySelector<HTMLElement>('.s-stats'); expect(el).not.toBeNull(); return el! })
    await expect(Math.abs(stats.lastElementChild!.getBoundingClientRect().right - stats.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
  },
}
