import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getRoute, hrefTo } from '../lib/router.ts'
import { update } from '../lib/store.ts'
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
