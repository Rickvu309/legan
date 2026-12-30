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
