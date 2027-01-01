import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.tsx'
import { api } from '../../lib/remote/index.ts'
import { getState, update } from '../../lib/store.ts'
import { ownerAlone } from './firstInvite.ts'

const meta = {
  title: 'Pages/Membership',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

function standIn() {
  return invitationFixture(false)
}

function emptyList() {
  return invitationFixture(true)
}

function invitationFixture(empty: boolean) {
  const members = api().members
  const original = { ...members }
  const dates = { sent: '2027-01-01T12:00:00Z', ends: '2027-01-15T12:00:00Z' }
  let nextId = 1
  let pending: Awaited<ReturnType<typeof members.pending>> = empty ? [] : [
    { id: 'one', address: 'design@example.test', role: 'Member', inviter: 'Mai', ...dates },
    { id: 'two', address: 'product@example.test', role: 'Admin', inviter: null, ...dates },
  ]
  members.setRole = async (id, role) => { update(s => ({ people: s.people.map(p => p.id === id ? { ...p, role } : p) })) }
  members.remove = async id => { update(s => ({ people: s.people.filter(p => p.id !== id) })) }
  members.pending = async () => pending
  members.withdraw = async id => { pending = pending.filter(i => i.id !== id) }
  members.invite = async (address, role, name) => {
    const { workspace, people, session } = getState()
    const confirmName = !pending.length && ownerAlone(workspace, { people, me: session.me })
    if (confirmName && !name) return { status: 'invalid_name', message: 'Enter your name.' }
    if (address.startsWith('team')) return { status: 'member' }
    if (address.startsWith('wait')) return { status: 'wait', retryAfter: 90 }
    if (confirmName && name) {
      update(s => ({ people: s.people.map(p => p.id === s.session.me ? { ...p, name } : p) }))
    }
    if (pending.some(item => item.address === address)) {
      pending = pending.map(item => item.address === address ? { ...item, role } : item)
    } else {
      pending = [...pending, { ...dates, id: 'invite-' + nextId++, address, role, inviter: null }]
    }
    return { status: 'sent' }
  }
  return () => { Object.assign(members, original) }
}

const setup = () => update(s => ({
  conversation: false,
  workspaceInvites: true, workspaceFactoryMembers: true, workspace: { ...s.workspace, role: 'Owner', isShared: false },
  people: s.people.filter(p => p.id === s.session.me),
}))

const nameLabel = 'Your name'
const canJoin = 'can join at office.legan.app'
const inDialog = (screen: ReturnType<typeof within>, name: string) => within(screen.getByRole('dialog', { name: 'Invite people' })).getByRole('button', { name })

function first(name: string) {
  return () => {
    setup()
    update(s => ({
      session: { ...s.session, email: 'studio.lead@example.test' },
      people: s.people.map(p => ({ ...p, name })),
    }))
  }
}

export const FirstInvitation: Story = {
  ...page('/members?invite=1', { setup: first('Studio Lead'), beforeEach: emptyList }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    await expect(await screen.findByLabelText(nameLabel)).toHaveValue('')
    await expect(screen.getByText(/They’ll see past work/)).toHaveTextContent('your chats about it')
  },
}

export const ChosenName: Story = {
  ...page('/members?invite=1', { setup: first('Editor'), beforeEach: emptyList }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    const members = api().members
    const invite = members.invite
    const names: unknown[] = []
    members.invite = (...args) => {
      names.push(args[2])
      return invite(...args)
    }
    await userEvent.type(await screen.findByLabelText('Email addresses'), 'new@example.test')
    await waitFor(() => expect(inDialog(screen, 'Invite')).toBeEnabled())
    await expect(screen.queryByLabelText(nameLabel)).toBeNull()
    await userEvent.click(inDialog(screen, 'Invite'))
    await waitFor(() => expect(screen.getByText(canJoin)).toBeVisible())
    await expect(names).toEqual(['Editor'])
  },
}

export const ChosenNameWithoutList: Story = {
  ...page('/members?invite=1', { setup: first('Editor'), beforeEach: () => {
    const restore = emptyList()
    api().members.pending = async () => { throw new Error('offline') }
    return restore
  } }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    await userEvent.type(await screen.findByLabelText('Email addresses'), 'new@example.test')
    await waitFor(() => expect(inDialog(screen, 'Invite')).toBeEnabled())
    await userEvent.click(inDialog(screen, 'Invite'))
    await waitFor(() => expect(screen.getByText(canJoin)).toBeVisible())
    await expect(screen.queryByLabelText(nameLabel)).toBeNull()
  },
}

export const ConfirmedName: Story = {
  ...page('/members?invite=1', { setup: first('Studio Lead'), beforeEach: emptyList }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    const field = await screen.findByLabelText(nameLabel)
    await userEvent.type(field, 'New Editor')
    await userEvent.type(screen.getByLabelText('Email addresses'), 'new@example.test')
    await userEvent.click(inDialog(screen, 'Invite'))
    await waitFor(() => expect(screen.getByText(canJoin)).toBeVisible())
    await expect(screen.queryByLabelText(nameLabel)).toBeNull()
    await userEvent.click(inDialog(screen, 'Close'))
    await waitFor(() => expect(screen.getByText('New Editor')).toBeVisible())
  },
}

export const Invited: Story = {
  ...page('/members?invite=1', { setup, beforeEach: standIn }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    await userEvent.type(await screen.findByLabelText('Email addresses'), 'new@example.test')
    await userEvent.click(inDialog(screen, 'Invite'))
    await waitFor(() => expect(inDialog(screen, 'Done')).toHaveFocus())
    await waitFor(() => expect(screen.getByText(canJoin)).toBeVisible())
    await expect(screen.queryByLabelText('Email addresses')).toBeNull()
    await expect(within(screen.getByRole('dialog', { name: 'Invite people' })).queryByRole('button', { name: 'Invite' })).toBeNull()
  },
}

export const InvitationDetail: Story = {
  ...page('/invitation/one', { setup, beforeEach: standIn }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'design@example.test' })).toBeVisible())
    await expect(screen.getByRole('button', { name: 'Withdraw' })).toBeEnabled()
  },
}

export const CancelBatch: Story = {
  ...page('/members?invite=1', { setup, beforeEach: standIn }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    const members = api().members
    const invite = members.invite
    const calls: string[] = []
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let firstSend: ReturnType<typeof invite> | undefined
    members.invite = (...args) => {
      calls.push(args[0])
      if (calls.length > 1) return invite(...args)
      firstSend = gate.then(() => invite(...args))
      return firstSend
    }
    try {
      await userEvent.type(await screen.findByLabelText('Email addresses'), 'one@example.test, two@example.test')
      await userEvent.click(inDialog(screen, 'Invite 2 people'))
      await expect(calls).toEqual(['one@example.test'])
      await userEvent.click(inDialog(screen, 'Close'))
    } finally {
      release()
      await firstSend
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(calls).toEqual(['one@example.test'])
  },
}

export const FirstInvitationRetry: Story = {
  ...page('/members?invite=1', { setup: first('Editor'), beforeEach: emptyList }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    const members = api().members
    const invite = members.invite
    const calls: string[] = []
    members.invite = async (...args) => {
      calls.push(args[0])
      if (calls.length === 2) return { status: 'wait', retryAfter: 60 }
      return invite(...args)
    }
    const field = await screen.findByLabelText('Email addresses')
    await userEvent.type(field, 'one@example.test, two@example.test')
    await userEvent.click(inDialog(screen, 'Invite 2 people'))
    await waitFor(() => expect(screen.getByText('Try again in 1 minute.')).toBeVisible())
    await expect(field).toHaveValue('two@example.test')
    await expect(screen.queryByLabelText(nameLabel)).toBeNull()
    await userEvent.click(inDialog(screen, 'Invite'))
    await waitFor(() => expect(screen.getAllByText(canJoin)).toHaveLength(2))
    await expect(calls).toEqual(['one@example.test', 'two@example.test', 'two@example.test'])
    await expect(screen.queryByLabelText('Email addresses')).toBeNull()
    await userEvent.click(inDialog(screen, 'Close'))
    const row = (await screen.findByRole('link', { name: 'one@example.test' })).closest<HTMLElement>('.invitation-row')!
    await userEvent.click(within(row).getByRole('button', { name: 'Withdraw' }))
    await waitFor(() => expect(screen.queryByRole('link', { name: 'one@example.test' })).toBeNull())
    await waitFor(() => expect(screen.getByRole('link', { name: 'two@example.test' })).toBeVisible())
  },
}

export const NameRequested: Story = {
  ...page('/members?invite=1', { setup: first('Studio Lead'), beforeEach: () => {
    const restore = standIn()
    api().members.invite = async () => ({ status: 'invalid_name', message: 'Enter your name.' })
    return restore
  } }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    const field = await screen.findByLabelText('Email addresses')
    await userEvent.type(field, 'new@example.test')
    await expect(screen.queryByLabelText(nameLabel)).toBeNull()
    await userEvent.click(inDialog(screen, 'Invite'))
    await waitFor(() => expect(screen.getByText('Enter your name.')).toBeVisible())
    const name = screen.getByLabelText(nameLabel)
    await expect(name).toHaveFocus()
    await expect(name).toHaveValue('')
    await expect(name).toHaveAccessibleDescription('Enter your name.')
    await userEvent.keyboard('Editor')
    await expect(name).toHaveValue('Editor')
    await expect(screen.queryByText('Enter your name.')).toBeNull()
    await expect(inDialog(screen, 'Invite')).toBeEnabled()
    await expect(field).toHaveValue('new@example.test')
  },
}

export const Pending: Story = page('/members', { setup, beforeEach: standIn })

export const FoldPending: Story = {
  ...Pending,
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await screen.findByRole('link', { name: 'design@example.test' })
    const fold = within(screen.getByRole('heading', { name: 'Pending' })).getByRole('button', { name: 'Pending 2' })
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(fold)
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await expect(screen.queryByRole('link', { name: 'design@example.test' })).toBeNull()
  },
}

export const NothingPending: Story = {
  ...page('/members', { setup, beforeEach: emptyList }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await screen.findByRole('button', { name: 'Invite' })
    await expect(screen.queryByRole('heading', { name: 'Pending' })).toBeNull()
    await expect(screen.queryByText('No pending invitations.')).toBeNull()
    const search = screen.getByRole('textbox', { name: 'Search by name or email' })
    await userEvent.type(search, 'tuan')
    await expect(screen.queryByRole('heading', { name: 'Pending' })).toBeNull()
    await userEvent.type(search, 'nobody')
    await waitFor(() => expect(screen.getByText(/^No members match/)).toBeVisible())
    await userEvent.clear(search)
    await userEvent.click(screen.getByRole('button', { name: /^Filter by role/ }))
    await userEvent.click(await within(canvasElement.ownerDocument.body).findByRole('menuitemradio', { name: 'Pending invitations' }))
    await waitFor(() => expect(screen.getByText('No pending invitations.')).toBeVisible())
  },
}

export const PendingInSettings: Story = page('/settings/members', { setup, beforeEach: standIn })

export const SearchPending: Story = {
  ...Pending,
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    const search = await screen.findByRole('textbox', { name: 'Search by name or email' })
    await userEvent.type(search, 'DESIGN')
    await waitFor(() => expect(screen.getByRole('link', { name: 'design@example.test' })).toBeVisible())
    await expect(screen.queryByRole('link', { name: 'product@example.test' })).toBeNull()
    await expect(search).toHaveFocus()
  },
}

export const WithdrawWhenClosed: Story = {
  ...page('/members', { beforeEach: standIn, setup: () => {
    setup()
    update(() => ({ workspaceInvites: false }))
  } }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await screen.findByRole('link', { name: 'design@example.test' })
    await expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull()
    for (const address of ['design@example.test', 'product@example.test']) {
      const row = (await screen.findByRole('link', { name: address })).closest<HTMLElement>('.invitation-row')!
      await userEvent.click(within(row).getByRole('button', { name: 'Withdraw' }))
      await waitFor(() => expect(screen.queryByRole('link', { name: address })).toBeNull())
    }
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Pending' })).toBeNull())
    await expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull()
  },
}

export const AdminInvitation: Story = {
  ...page('/members?invite=1', { setup, beforeEach: standIn }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    await userEvent.click(await screen.findByRole('button', { name: 'Role: Member' }))
    await waitFor(() => expect(screen.getByText('Admins can invite and remove people.')).toBeVisible())
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Admin' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Role: Admin' })).toBeVisible())
  },
}

export const MixedAnswers: Story = {
  ...page('/members?invite=1', { setup, beforeEach: standIn }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    const field = await screen.findByLabelText('Email addresses')
    await expect(screen.getByText(/They’ll see past work/)).toHaveTextContent('your chats about it')
    await userEvent.click(field)
    await userEvent.paste('new@example.test, team@example.test, wait@example.test')
    await userEvent.click(inDialog(screen, 'Invite 3 people'))
    await waitFor(() => expect(screen.getByText(canJoin)).toBeVisible())
    await expect(field).toHaveValue('team@example.test, wait@example.test')
  },
}

export const ClearedFailures: Story = {
  ...MixedAnswers,
  play: async context => {
    await MixedAnswers.play?.(context)
    const screen = within(context.canvasElement.ownerDocument.body)
    const field = screen.getByLabelText('Email addresses')
    await userEvent.clear(field)
    await expect(field).toHaveFocus()
    await expect(inDialog(screen, 'Done')).toBeEnabled()
    await userEvent.type(field, 'next@example.test')
    await userEvent.click(inDialog(screen, 'Invite'))
    await waitFor(() => expect(screen.queryByLabelText('Email addresses')).toBeNull())
    await expect(screen.queryByText('Already a member')).toBeNull()
  },
}

export const MixedAnswersRetry: Story = {
  ...page('/members?invite=1', { setup, beforeEach: standIn }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    const members = api().members
    const invite = members.invite
    const calls: string[] = []
    const sent = ['one@example.test', 'two@example.test']
    const remaining = ['three@example.test', 'four@example.test', 'five@example.test']
    let limited = true
    members.invite = async (...args) => {
      calls.push(args[0])
      if (limited && args[0] === remaining[0]) return { status: 'wait', retryAfter: 90 }
      return invite(...args)
    }
    const field = await screen.findByLabelText('Email addresses')
    await userEvent.click(field)
    await userEvent.paste([...sent, ...remaining].join(', '))
    await userEvent.click(inDialog(screen, 'Invite 5 people'))
    await waitFor(() => expect(screen.getByText('Try again in 2 minutes.')).toBeVisible())
    await expect(calls).toEqual([...sent, remaining[0]])
    await expect(field).toHaveValue(remaining.join(', '))
    limited = false
    await userEvent.click(inDialog(screen, 'Invite 3 people'))
    await waitFor(() => expect(screen.getAllByText(canJoin)).toHaveLength(5))
    await expect(calls).toEqual([...sent, remaining[0], ...remaining])
    await expect(screen.queryByLabelText('Email addresses')).toBeNull()
    await expect(screen.queryByText('Try again in 2 minutes.')).toBeNull()
  },
}

const colleague = {
  id: 'colleague', joined: '2026-01-02', role: 'Member' as const, name: 'Mai', first: 'Mai', initials: 'M', title: '', color: 'var(--external-avatar)',
  teams: [], online: false, lastSeen: '', localTime: '',
}

function withColleague() {
  setup()
  update(s => ({ people: [...s.people, colleague], workspace: { ...s.workspace, isShared: true } }))
}

export const InvitationAccepted: Story = {
  ...page('/members', { setup, beforeEach: standIn }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await screen.findByRole('link', { name: 'design@example.test' })
    const other = screen.getByRole('link', { name: 'product@example.test' })
    other.focus()
    const pending = await api().members.pending()
    api().members.pending = async () => pending.slice(1)
    withColleague()
    await screen.findByRole('button', { name: 'More for Mai' })
    await waitFor(() => expect(screen.queryByRole('link', { name: 'design@example.test' })).toBeNull())
    await expect(other).toHaveFocus()
  },
}

export const Colleague: Story = {
  ...page('/members', { beforeEach: standIn, setup: withColleague }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    const row = (await screen.findByRole('button', { name: 'More for Mai' })).closest('tr')!
    await expect(row).toHaveTextContent('Jan 2, 2026')
    await expect(row).not.toHaveTextContent('undefined')
    await expect(row).not.toHaveTextContent('@')
    const search = screen.getByLabelText('Search by name or email')
    await userEvent.type(search, 'Mai')
    await expect(search).toHaveFocus()
    const more = screen.getByRole('button', { name: 'More for Mai' })
    for (let i = 0; i < 20 && document.activeElement !== more; i++) await userEvent.tab()
    await expect(more).toHaveFocus()
    await waitFor(() => expect(more).toBeVisible())
    await userEvent.clear(search)
  },
}

export const ColleagueProfile: Story = {
  ...page('/person/colleague', { beforeEach: standIn, setup: withColleague }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Mai' })).toBeVisible())
    await expect(screen.getByText('Jan 2, 2026')).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Copy email' })).toBeNull()
  },
}

export const RoleChoice: Story = {
  ...page('/members', { beforeEach: standIn, setup: withColleague }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    await userEvent.click(await screen.findByRole('button', { name: 'Member, change role for Mai' }))
    await expect(await screen.findByRole('menuitemcheckbox', { name: 'Member' })).toBeChecked()
    await waitFor(() => expect(screen.getByText('Admins can invite and remove people.')).toBeVisible())
  },
}

export const OwnerProfile: Story = {
  ...page('/settings/account', { setup: withColleague }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Owner')).toBeVisible()
  },
}

export const ColleagueAccess: Story = {
  ...page('/settings/members/colleague', { beforeEach: standIn, setup: withColleague }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    const person = (await screen.findByText('Mai')).closest('.s-user')!
    await expect(person).not.toHaveTextContent('undefined')
    await expect(person).not.toHaveTextContent('@')
  },
}

function departure(leave: boolean): Story {
  const id = colleague.id
  return {
    ...page('/members', { beforeEach: standIn, setup: () => {
      setup()
      update(s => ({
        workspaceInvites: false,
        session: { ...s.session, me: leave ? id : s.session.me },
        workspace: { ...s.workspace, role: leave ? 'Member' : 'Owner', isShared: true },
        people: [...s.people, colleague],
        teams: [{ ...s.teams[0]!, name: 'Studio', lead: id, access: 'invite', members: [id] }],
        projects: [{ ...s.projects[0]!, name: 'Autumn launch', lead: id }],
      }))
    } }),
    play: async ({ canvasElement }) => {
      const screen = within(canvasElement.ownerDocument.body)
      await userEvent.click(await screen.findByRole('button', { name: 'More for Mai' }))
      await userEvent.click(await screen.findByText(leave ? 'Leave workspace' : 'Remove from workspace'))
      const question = await screen.findByRole('alertdialog', { name: leave ? 'Leave Kestrel Co?' : 'Remove Mai?' })
      const dialog = within(question)
      await expect(question).toHaveAccessibleDescription(leave ? /You’ll need a new invitation to return\./ : /Mai loses access to Kestrel Co\./)
      await expect(question).toHaveAccessibleDescription(leave ? /Your unfinished jobs stop\./ : /Their unfinished jobs stop\./)
      await expect(question).toHaveAccessibleDescription(leave ? /Your work stays, but nobody can open your private documents\./ : /Their work stays, but nobody can open their private documents\./)
      await waitFor(() => expect(dialog.getByText('Autumn launch')).toBeVisible())
      await waitFor(() => expect(dialog.getByText('Private teams without members:')).toBeVisible())
    },
  }
}

export const RemoveQuestion = departure(false)
export const LeaveQuestion = departure(true)

export const RemovalPending: Story = {
  ...RemoveQuestion,
  play: async context => {
    await RemoveQuestion.play?.(context)
    const screen = within(context.canvasElement.ownerDocument.body)
    const question = screen.getByRole('alertdialog', { name: 'Remove Mai?' })
    const dialog = within(question)
    const members = api().members
    const remove = members.remove
    const reply = Promise.withResolvers<void>()
    members.remove = async (...args) => {
      await remove(...args)
      await reply.promise
    }
    try {
      await userEvent.click(dialog.getByRole('button', { name: 'Remove' }))
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled()
      await expect(dialog.queryByRole('alert')).toBeNull()
      await userEvent.keyboard('{Escape}')
      await userEvent.click(dialog.getByRole('button', { name: 'Close' }))
      await expect(question).toBeVisible()
    } finally {
      reply.resolve()
    }
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Remove Mai?' })).toBeNull())
    await waitFor(() => expect(screen.getByText('Member removed')).toBeVisible())
  },
}

function studio(state: 'open' | 'private' | 'outside' | 'last') {
  return () => {
    if (state === 'open') setup()
    else withColleague()
    update(s => {
      const outside = state === 'outside'
      const team = {
        id: 'studio', name: 'Studio', key: 'STU', icon: 'teamClient', description: '', created: 'Today',
        joined: !outside, pinned: !outside, lead: outside || state === 'last' ? null : s.session.me,
        ...(outside ? {} : { members: state === 'private' ? [s.session.me, colleague.id] : [s.session.me] }),
      }
      return { teams: [{ ...team, access: state === 'open' ? 'open' : 'invite' }] }
    })
  }
}

export const PrivateTeam: Story = {
  ...page('/settings/teams/studio', { setup: studio('private') }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove Mai' })).toBeVisible())
    await expect(screen.getByText('Team lead')).toBeVisible()
  },
}

export const HiddenRoster: Story = {
  ...page('/settings/teams', { setup: studio('outside') }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    const row = (await screen.findByRole('button', { name: 'More for Studio' })).closest('tr')!
    await expect(within(row).getAllByText('-')).toHaveLength(2)
    await expect(within(row).queryByRole('button', { name: 'Join team' })).toBeNull()
  },
}

export const OwnerEntry: Story = {
  ...page('/team/studio', { setup: studio('outside') }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await waitFor(() => expect(screen.getByText('The team will see that you joined.')).toBeVisible())
    await expect(screen.getByRole('button', { name: 'Join team' })).toBeEnabled()
  },
}

export const MakePrivate: Story = {
  ...page('/settings/teams', { setup: studio('open') }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    await userEvent.click(await screen.findByRole('button', { name: 'More for Studio' }))
    await userEvent.click(await screen.findByText('Make private'))
    await waitFor(() => expect(screen.getByText(/Projects without a team stay open/)).toBeVisible())
    await expect(screen.getByRole('button', { name: 'Make private' })).toBeEnabled()
  },
}

export const LastMember: Story = {
  ...page('/settings/teams/studio', { setup: studio('last') }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement)
    await waitFor(() => expect(screen.getByText('Add another member before leaving this private team.')).toBeVisible())
    await expect(screen.getByText('Add member')).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Leave team' })).toBeNull()
  },
}

export const ProjectMembers: Story = {
  ...page('/project/launch', { setup: () => {
    withColleague()
    update(s => ({ projects: [{ ...s.projects[0]!, id: 'launch', name: 'Launch', members: [s.session.me], lead: s.session.me }] }))
  } }),
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement.ownerDocument.body)
    await userEvent.click(await screen.findByRole('button', { name: /^Members\b/ }))
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: /\bMai$/ })).toBeVisible())
  },
}
