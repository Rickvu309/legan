import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.tsx'
import { api } from '../../lib/remote/index.ts'
import { update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Membership',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

function standIn() {
  const members = api().members
  const original = { ...members }
  const dates = { sent: '2027-01-01T12:00:00Z', ends: '2027-01-15T12:00:00Z' }
  let pending: Awaited<ReturnType<typeof members.pending>> = [
    { id: 'one', address: 'design@example.test', role: 'Member', inviter: 'Mai', ...dates },
    { id: 'two', address: 'product@example.test', role: 'Admin', inviter: null, ...dates },
  ]
  members.setRole = async (id, role) => { update(s => ({ people: s.people.map(p => p.id === id ? { ...p, role } : p) })) }
  members.remove = async id => { update(s => ({ people: s.people.filter(p => p.id !== id) })) }
  members.pending = async () => pending
  members.withdraw = async id => { pending = pending.filter(i => i.id !== id) }
  members.invite = async (address, role) => {
    if (address.startsWith('team')) return { status: 'member' }
    if (address.startsWith('wait')) return { status: 'wait', retryAfter: 90 }
    pending = [...pending, { ...dates, id: 'three', address, role, inviter: null }]
    return { status: 'sent' }
  }
  return () => { Object.assign(members, original) }
}

const setup = () => update(s => ({
  workspaceInvites: true, workspace: { ...s.workspace, role: 'Owner' },
  people: s.people.filter(p => p.id === s.session.me),
  settings: { ...s.settings, preferences: { ...s.settings.preferences, theme: 'Light' } },
}))

export const Pending: Story = page('/members', { setup, beforeEach: standIn })

export const MixedAnswers: Story = {
  ...page('/members?invite=1', { setup, beforeEach: standIn }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    const field = await screen.findByLabelText('Email addresses')
    await userEvent.click(field)
    await userEvent.paste('new@example.test, team@example.test, wait@example.test')
    await userEvent.click(await screen.findByRole('button', { name: 'Send 3 invitations' }))
    await expect(await screen.findByText('Invitation sent')).toBeVisible()
    await expect(field).toHaveValue('team@example.test, wait@example.test')
  },
}

function departure(leave: boolean): Story {
  const id = 'colleague'
  return {
    ...page('/members', { beforeEach: standIn, setup: () => {
      setup()
      update(s => ({
        workspaceInvites: false,
        session: { ...s.session, me: leave ? id : s.session.me },
        workspace: { ...s.workspace, role: leave ? 'Member' : 'Owner', isShared: true },
        people: [...s.people, { ...s.people[0]!, id, role: 'Member', name: 'Mai', first: 'Mai', initials: 'M', email: 'mai@example.test', username: 'mai' }],
        teams: [{ ...s.teams[0]!, name: 'Studio', lead: id, access: 'invite', members: [id] }],
        projects: [{ ...s.projects[0]!, name: 'Autumn launch', lead: id }],
      }))
    } }),
    play: async ({ canvasElement }) => {
      const screen = within(canvasElement.ownerDocument.body)
      await userEvent.click(await screen.findByRole('button', { name: 'More for Mai' }))
      await userEvent.click(await screen.findByText(leave ? 'Leave workspace' : 'Remove from workspace'))
      const dialog = within(await screen.findByRole('dialog'))
      await expect(dialog.getByText('Autumn launch')).toBeVisible()
      await expect(dialog.getByText('Private teams without members')).toBeVisible()
    },
  }
}

export const RemoveQuestion = departure(false)
export const LeaveQuestion = departure(true)
