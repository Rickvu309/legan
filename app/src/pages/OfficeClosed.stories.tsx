import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { api } from '../lib/remote/index.ts'
import { getRoute, hrefTo } from '../lib/router.ts'
import { getState, update } from '../lib/store.ts'
import { page, pageParameters } from './StoryPage.tsx'

const meta = {
  title: 'Pages/Office closed',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const closed = () => update({ officeClosed: true })
const shared = (role: 'Owner' | 'Member', factory: boolean) => update(s => ({
  officeClosed: true, conversation: false, workspaceInvites: role === 'Owner', workspaceFactory: factory, workspaceFactoryMembers: true,
  workspace: { ...s.workspace, name: 'Studio', isShared: true, role },
  session: { ...s.session, me: role === 'Owner' ? s.session.me : 'hp' },
}))

const noInvitations = () => {
  const { members } = api()
  const { pending } = members
  members.pending = async () => []
  return () => { members.pending = pending }
}

const noOffice = async (root: HTMLElement) => {
  await expect(root.querySelector('.rail-ws')).toBeNull()
  await expect(within(root).queryByRole('link', { name: /Office|^(Inbox|My issues|Work|Reviews)$/ })).toBeNull()
}

export const PrivateBeta: Story = {
  ...page('/issues', { setup: closed }),
  name: 'An Office page says that Office is in private beta, and no Office shortcut works there',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Office is in private beta')).toBeVisible()
    await expect(canvas.getByText('Your work here is kept. Use Factory for now.')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Open Factory' })).toHaveAttribute('href', hrefTo('/factory'))
    await noOffice(canvasElement)
    await userEvent.keyboard('c')
    await userEvent.keyboard('gi')
    await expect(screen.queryByRole('dialog')).toBeNull()
    await expect(getRoute().path).toBe('/issues')
  },
}

export const PrivateBetaDark: Story = { ...page('/issues', { setup: closed }), globals: { theme: 'dark' } }

export const FactorySidebar: Story = {
  ...page('/factory/invoices', { setup: closed }),
  name: 'Factory has no way to Office, and its shortcuts lead nowhere',
  play: async ({ canvasElement }) => {
    const side = within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))
    await expect(side.getByRole('link', { name: /^Settings/ })).toBeVisible()
    await noOffice(canvasElement)
    await userEvent.keyboard('gm')
    await expect(getRoute().path).toBe('/factory/invoices')
  },
}

export const AccountSettingsInFactory: Story = {
  ...page('/factory/invoices/settings', { setup: closed }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('link', { name: 'Account settings' })).toBeVisible()
  },
}

export const Settings: Story = {
  ...page('/settings', { setup: closed }),
  name: 'Settings has no Office group, and Back to app goes to Factory',
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation', { name: 'Settings sections' }))
    await expect([...canvasElement.querySelectorAll('.s-group')].map(group => group.textContent)).toEqual(['My account', 'Workspace', 'Factory'])
    await expect(nav.queryByRole('link', { name: 'Labels' })).toBeNull()
    await expect(nav.getByRole('link', { name: 'AI & agents' })).toBeVisible()
    await userEvent.click(within(canvasElement).getByRole('link', { name: 'Back to app' }))
    await waitFor(() => expect(getRoute().path).toMatch(/^\/factory/))
  },
}

export const Members: Story = {
  ...page('/members', { setup: () => shared('Owner', true), beforeEach: noInvitations }),
  name: 'Members opens beside the Settings sidebar, and the way back leads to Factory',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const nav = within(await canvas.findByRole('navigation', { name: 'Settings sections' }))
    await expect(nav.getByRole('link', { name: 'Members' })).toHaveAttribute('aria-current', 'page')
    await noOffice(canvasElement)
    await expect(canvas.getByRole('link', { name: /^Legan/ })).toHaveAttribute('href', hrefTo('/settings/agents'))
    await userEvent.click(await canvas.findByRole('button', { name: 'Invite' }))
    await expect(await screen.findByRole('switch', { name: 'Factory' })).toBeChecked()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(canvas.getByRole('link', { name: 'Back to app' }))
    await waitFor(() => expect(getRoute().path).toMatch(/^\/factory/))
  },
}

export const Teams: Story = {
  ...page('/teams', { setup: closed }),
  name: 'A team opens its settings, because its home is an Office page',
  play: async ({ canvasElement }) => {
    const team = getState().teams.find(one => one.joined && !one.archived)!
    await userEvent.click(await within(canvasElement).findByText(team.name))
    await waitFor(() => expect(getRoute().path).toBe('/settings/teams/' + team.id))
    await expect(within(canvasElement).queryByText('Triage')).toBeNull()
  },
}

export const MemberWithoutFactory: Story = {
  ...page('/factory', { setup: () => shared('Member', false) }),
  name: 'A Member without Factory reads whom to ask, and can still reach their account',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'You don’t have Factory' })).toBeVisible()
    await noOffice(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: /^Account:/ }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /^Log out/ })).toBeVisible())
  },
}

export const NoProjects: Story = {
  ...page('/factory', { fresh: true, setup: closed }),
  name: 'A new workspace without projects can start one, and the account menu is there',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('No projects yet')).toBeVisible()
    await expect(canvas.getByRole('button', { name: /^Account:/ })).toBeVisible()
  },
}
