import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { Person } from '../../../../shared/index.ts'
import { inFrame, page, pageParameters } from '../StoryPage.tsx'
import { api, ApiError } from '../../lib/remote/index.ts'
import { update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Factory for Members',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

const person = (id: string, name: string, role: Person['role'], factory?: boolean): Person => ({
  id, name, role, ...(factory && { factory }), joined: '2026-11-02', first: name, initials: name.slice(0, 2).toUpperCase(), title: '',
  color: 'var(--external-avatar)', teams: [], online: false, lastSeen: '', localTime: '',
})

const ALEX = person('alex', 'Alex', 'Member', true)
const MAI = person('mai', 'Mai', 'Member')
const LAN = person('lan', 'Lan', 'Admin')

const studio = (role: 'Owner' | 'Admin' | 'Member', open = true) => () => update(s => ({
  conversation: false,
  workspaceInvites: role !== 'Member', workspaceFactoryMembers: open, workspaceFactory: role !== 'Member',
  workspace: { ...s.workspace, name: 'Studio', role, isShared: true },
  session: { ...s.session, me: role === 'Owner' ? s.session.me : role === 'Admin' ? LAN.id : MAI.id },
  people: [...s.people.filter(p => p.id === s.session.me), LAN, ALEX, MAI],
}))

type Saving = (id: string, factory: boolean) => Promise<void>

const saved: Saving = async (id, factory) => { update(s => ({ people: s.people.map(p => p.id === id ? { ...p, factory } : p) })) }

const members = (setFactory: Saving) => () => {
  const all = api().members
  const original = { ...all }
  const dates = { sent: '2027-01-01T12:00:00Z', ends: '2027-01-15T12:00:00Z' }
  let pending: Awaited<ReturnType<typeof all.pending>> = [{ id: 'one', address: 'design@example.test', role: 'Member', factory: true, inviter: 'Lan', ...dates }]
  all.setFactory = setFactory
  all.pending = async () => pending
  all.invite = async (address, role, _name, factory) => {
    pending = [...pending, { ...dates, id: 'invite-' + pending.length, address, role, ...(factory && { factory: true as const }), inviter: null }]
    return { status: 'sent' }
  }
  return () => { Object.assign(all, original) }
}

const rowOf = async (canvasElement: HTMLElement, name: string) => {
  const screen = within(canvasElement)
  return within((await screen.findByRole('button', { name: 'More for ' + name })).closest('tr')!)
}

export const On: Story = {
  ...page('/members', { setup: studio('Owner'), beforeEach: members(saved) }),
  name: 'The Owner turns Factory on for a Member at once, and the Owner and Admins always have it',
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'Factory' })).toBeVisible())
    await expect((await rowOf(canvasElement, 'Lan')).getByText('Always on')).toBeVisible()
    await expect((await rowOf(canvasElement, 'Alex')).getByRole('switch', { name: 'Factory for Alex' })).toBeChecked()
    const mai = (await rowOf(canvasElement, 'Mai')).getByRole('switch', { name: 'Factory for Mai' })
    await expect(mai).not.toBeChecked()
    await userEvent.click(mai)
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Factory for Mai' })).toBeChecked())
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

export const Off: Story = {
  ...page('/members', { setup: studio('Owner'), beforeEach: members(saved) }),
  name: 'Turning Factory off asks first and says that the person’s waiting and running Factory work stops',
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click((await rowOf(canvasElement, 'Alex')).getByRole('switch', { name: 'Factory for Alex' }))
    const dialog = within(await body.findByRole('alertdialog', { name: 'Turn off Factory for Alex?' }))
    await expect(dialog.getByText('Their waiting and running Factory work stops.')).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(body.getByRole('switch', { name: 'Factory for Alex' })).not.toBeChecked())
  },
}

export const Saving: Story = {
  ...page('/members', { setup: studio('Owner'), beforeEach: members(() => new Promise(() => {})) }),
  name: 'The switch shows that it saves and can’t be pressed again meanwhile',
  play: async ({ canvasElement }) => {
    const row = await rowOf(canvasElement, 'Mai')
    await userEvent.click(row.getByRole('switch', { name: 'Factory for Mai' }))
    await waitFor(() => expect(row.getByRole('status')).toHaveTextContent('Saving…'))
    await expect(row.getByRole('switch', { name: 'Factory for Mai' })).toBeChecked()
    await expect(row.getByRole('switch', { name: 'Factory for Mai' })).toBeDisabled()
  },
}

export const Failed: Story = {
  ...page('/members', { setup: studio('Owner'), beforeEach: members(async () => { throw new ApiError({ status: 412, code: 'membership_changed', message: 'changed' }) }) }),
  name: 'When saving fails the switch goes back and says why in plain words',
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const row = await rowOf(canvasElement, 'Mai')
    await userEvent.click(row.getByRole('switch', { name: 'Factory for Mai' }))
    await waitFor(() => expect(body.getByText('Their profile changed. Check and try again.')).toBeVisible())
    await expect(row.getByRole('switch', { name: 'Factory for Mai' })).not.toBeChecked()
    await expect(row.getByRole('switch', { name: 'Factory for Mai' })).toBeEnabled()
  },
}

export const Admin: Story = {
  ...page('/members', { setup: studio('Admin'), beforeEach: members(saved) }),
  name: 'An Admin chooses who has Factory too, and has it always',
  play: async ({ canvasElement }) => {
    await expect((await rowOf(canvasElement, 'Lan')).getByText('Always on')).toBeVisible()
    await expect((await rowOf(canvasElement, 'Mai')).getByRole('switch', { name: 'Factory for Mai' })).toBeEnabled()
  },
}

export const MemberLooks: Story = {
  ...page('/members', { setup: studio('Member'), beforeEach: members(saved) }),
  name: 'A Member sees no Factory column',
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await rowOf(canvasElement, 'Alex')
    await expect(screen.queryByRole('columnheader', { name: 'Factory' })).toBeNull()
    await expect(screen.queryByRole('switch')).toBeNull()
  },
}

export const ClosedWorkspace: Story = {
  ...page('/members?invite=1', { setup: studio('Owner', false), beforeEach: members(saved) }),
  name: 'While the workspace can’t give Factory to Members, no column and no choice shows',
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = within(await body.findByRole('dialog', { name: 'Invite people' }))
    await expect(dialog.queryByRole('switch', { name: 'Factory' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await expect(body.queryByRole('columnheader', { name: 'Factory' })).toBeNull()
    await expect(body.queryByText(/with Factory/)).toBeNull()
  },
}

export const Invitation: Story = {
  ...page('/members?invite=1', { setup: studio('Owner'), beforeEach: members(saved) }),
  name: 'The invite window offers Factory to a Member, off, with what it gives, and the pending list says it',
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = within(await body.findByRole('dialog', { name: 'Invite people' }))
    const factory = dialog.getByRole('switch', { name: 'Factory' })
    await expect(factory).not.toBeChecked()
    await expect(factory).toHaveAccessibleDescription('Plans and builds in the projects they can open.')
    await userEvent.click(dialog.getByRole('button', { name: 'Role: Member' }))
    await userEvent.click(await body.findByRole('menuitemradio', { name: 'Admin' }))
    await waitFor(() => expect(dialog.queryByRole('switch', { name: 'Factory' })).toBeNull())
    await userEvent.click(dialog.getByRole('button', { name: 'Role: Admin' }))
    await userEvent.click(await body.findByRole('menuitemradio', { name: 'Member' }))
    await userEvent.click(await dialog.findByRole('switch', { name: 'Factory' }))
    await userEvent.type(dialog.getByLabelText('Email addresses'), 'alex@example.test')
    await userEvent.click(dialog.getByRole('button', { name: 'Invite' }))
    await userEvent.click(await dialog.findByRole('button', { name: 'Done' }))
    await waitFor(() => expect(body.getAllByText(/^Member with Factory\. Expires/)).toHaveLength(2))
  },
}

export const Narrow: Story = {
  ...inFrame('pages-factory-for-members--on', 390, 'Members on a narrow screen'),
  name: 'On a narrow screen each Member keeps the Factory switch',
}
