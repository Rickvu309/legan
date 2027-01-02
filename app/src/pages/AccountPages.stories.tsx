import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Person } from '../../../shared/index.ts'
import { api } from '../lib/remote/index.ts'
import { getRoute, hrefTo, navigate } from '../lib/router.ts'
import { getState, update } from '../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from './StoryPage.tsx'

const meta = {
  title: 'Pages/Account pages in Factory',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

type Role = 'Owner' | 'Admin' | 'Member'
type Members = ReturnType<typeof api>['members']
type Pending = Awaited<ReturnType<Members['pending']>>

const ME: Record<Role, string> = { Owner: 'mv', Admin: 'ln', Member: 'hp' }

const as = (role: Role) => () => update(s => ({
  officeClosed: true, conversation: false, workspaceInvites: role !== 'Member', workspaceFactory: role !== 'Member', workspaceFactoryMembers: true,
  workspace: { ...s.workspace, isShared: true, role },
  session: { ...s.session, me: ME[role] },
  people: s.people.map(person => ({ ...person, role: person.id === 'ln' ? 'Admin' as const : 'Member' as const, ...(person.id === 'tn' && { factory: true as const }) })),
}))

const INVITED: Pending = [{ id: 'one', address: 'design@example.test', role: 'Member', factory: true, inviter: 'Lan Nguyễn', sent: '2027-01-01T12:00:00Z', ends: '2027-01-15T12:00:00Z' }]

const answering = (change: Partial<Members> = {}) => () => {
  const { members } = api()
  const before = { ...members }
  Object.assign(members, { pending: async () => [], ...change })
  return () => { Object.assign(members, before) }
}

const invited = { pending: async () => INVITED }

const shown = (path: string, { role = 'Owner', answers = {}, setup }: { role?: Role; answers?: Partial<Members>; setup?: () => unknown } = {}) =>
  page(path, { setup: () => { as(role)(); setup?.() }, beforeEach: answering(answers) })

const side = async (root: HTMLElement) => within(await within(root).findByRole('complementary', { name: 'Settings' }))
const dark = { globals: { theme: 'dark' } }
const phone = (id: string, width = 390): Story => ({
  ...inFrame('pages-account-pages-in-factory--' + id, width, 'On a phone'),
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-account-pages-in-factory--' + id, found => found.querySelector('main [aria-current=page]'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(win.innerWidth)
    for (const control of doc.querySelectorAll<HTMLElement>('main button, main a[href], main input')) {
      const box = control.getBoundingClientRect()
      if (box.width) await expect(box.right, control.getAttribute('aria-label') ?? control.textContent).toBeLessThanOrEqual(win.innerWidth)
    }
  },
})

const LONG = 'Nguyễn Trần Thị Bảo Ngọc Phương Quỳnh Hương Giang Tuyết Nhung'
const crowd = () => update(s => {
  const like = s.people.find(person => person.id === 'hp')!
  const one = (i: number): Person => ({
    ...like, id: 'p' + i, name: i === 0 ? LONG : i === 1 ? 'W'.repeat(60) : 'Người ' + i, email: i === 0 ? 'a'.repeat(60) + '@example.test' : `nguoi${i}@example.test`,
    initials: 'N' + (i % 10), role: i % 9 === 2 ? 'Admin' : 'Member', joined: '2026-11-02', ...(i % 3 === 0 && { factory: true as const }),
  })
  return { people: [...s.people, ...Array.from({ length: 200 - s.people.length }, (_, i) => one(i))], workspace: { ...s.workspace, name: LONG } }
})

export const Profile: Story = {
  ...shown('/settings'),
  name: 'Settings opens Profile, beside one menu that holds account, workspace and Factory pages',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(getRoute().path).toBe('/settings/account'))
    await expect(document.documentElement.dataset['look']).toBe('factory')
    await expect(document.title).toBe('Legan Factory')
    const menu = await side(canvasElement)
    await expect(menu.getAllByRole('heading').map(one => one.textContent)).toEqual(['Account', 'Workspace', 'Factory'])
    await expect(menu.getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page')
    for (const name of ['Overview', 'Labels', 'Integrations']) await expect(menu.queryByRole('link', { name })).toBeNull()
    await expect(await within(canvasElement).findByRole('link', { name: 'View licenses' })).toBeVisible()
    await expect(menu.getByRole('button', { name: /^Account:/ })).toBeVisible()
  },
}

export const Preferences: Story = {
  ...shown('/settings/preferences'),
  name: 'Preferences has no choice that only counts in Office',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('heading', { level: 1, name: 'Preferences' })).toBeVisible()
    await expect(main.queryByText('Default home view')).toBeNull()
    await expect(main.queryByText(/issue|Inbox/)).toBeNull()
  },
}
export const PreferencesDark: Story = { ...shown('/settings/preferences'), ...dark }
export const PreferencesOnAPhone: Story = phone('preferences')
export const Notifications: Story = shown('/settings/notifications')
export const Appearance: Story = shown('/settings/appearance')

export const General: Story = {
  ...shown('/settings/workspace'),
  name: 'General names the workspace and its address, and the title bar says where it is',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('textbox', { name: 'Workspace name' })).toBeVisible()
    await expect(main.getByRole('textbox', { name: 'Address' })).toBeVisible()
    await expect(main.getByRole('link', { name: 'Workspace' })).toHaveAttribute('href', hrefTo('/settings/workspace'))
    await expect(main.queryByText(/fiscal/)).toBeNull()
  },
}
export const GeneralDark: Story = { ...shown('/settings/workspace'), ...dark }
export const GeneralOnAPhone: Story = phone('general')
export const GeneralWorstCase: Story = shown('/settings/workspace', { setup: crowd })
export const GeneralWorstCaseAt320: Story = phone('general-worst-case', 320)
export const GeneralForAMember: Story = {
  ...shown('/settings/workspace', { role: 'Member' }),
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('heading', { level: 1, name: 'General' })).toBeVisible()
    await expect(main.queryByRole('textbox')).toBeNull()
  },
}

export const Members: Story = {
  ...shown('/members', { answers: { ...invited, setRole: async () => {}, setFactory: async (id, factory) => { update(s => ({ people: s.people.map(one => one.id === id ? { ...one, factory } : one) })) } } }),
  name: 'Members lists people and invitations, and the Owner gives a Member Factory in the row',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    const table = within(await main.findByRole('table', { name: 'Members' }))
    await expect(await table.findByText('design@example.test')).toBeVisible()
    await expect(table.queryByText('Legan')).toBeNull()
    await expect(table.getAllByText('Always on')).toHaveLength(2)
    await userEvent.click(table.getByRole('switch', { name: 'Factory for Hải Phạm' }))
    await waitFor(() => expect(table.getByRole('switch', { name: 'Factory for Hải Phạm' })).toBeChecked())
    await expect(getRoute().path).toBe('/members')
  },
}
export const MembersDark: Story = { ...shown('/members', { answers: invited }), ...dark }
export const MembersOnAPhone: Story = phone('members')
export const MembersWorstCase: Story = {
  ...shown('/members', { answers: invited, setup: crowd }),
  name: '200 members with names that hardly fit',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('200 members, 1 invited')).toBeVisible()
    await expect(await within(canvasElement).findByText(LONG, { selector: '.rt-text bdi' })).toBeVisible()
  },
}
export const MembersWorstCaseAt320: Story = phone('members-worst-case', 320)
export const MembersOnATablet: Story = phone('members', 768)
export const OneMember: Story = shown('/members', { setup: () => update(s => ({ people: s.people.filter(one => one.id === s.session.me) })) })

export const MembersFound: Story = {
  ...shown('/members', { answers: invited }),
  name: 'A search keeps what matches, says what it filtered by, and Escape clears it',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    const table = within(await main.findByRole('table', { name: 'Members' }))
    await table.findByText('design@example.test')
    await userEvent.keyboard('/')
    await expect(main.getByRole('searchbox')).toHaveFocus()
    await userEvent.keyboard('nobody')
    await expect(await main.findByText('No members match')).toBeVisible()
    await expect(main.getByRole('group', { name: 'Filtered' })).toHaveTextContent('0 of 5, filtered by “nobody”')
    await userEvent.keyboard('{Escape}')
    await expect(await table.findByText('Hải Phạm')).toBeVisible()
  },
}

export const InvitationsFailed: Story = {
  ...shown('/members', { answers: { pending: async () => { throw new Error('offline') } } }),
  name: 'Members are there when the invitations can’t load, with a way to try again',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('alert')).toHaveTextContent('Couldn’t load the invitations.')
    await expect(main.getByText('Hải Phạm')).toBeVisible()
    api().members.pending = async () => INVITED
    await userEvent.click(main.getByRole('button', { name: 'Try again' }))
    await expect(await main.findByText('design@example.test')).toBeVisible()
  },
}

export const MembersForAMember: Story = {
  ...shown('/members', { role: 'Member' }),
  name: 'A Member sees who is here, and nothing they may not do',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByText('Hải Phạm')).toBeVisible()
    await expect(main.queryByRole('button', { name: 'Invite' })).toBeNull()
    await expect(main.queryByRole('switch')).toBeNull()
    await expect(main.queryByRole('button', { name: /^Role of/ })).toBeNull()
    const menu = await side(canvasElement)
    for (const name of ['Import', 'Software factory']) await expect(menu.queryByRole('link', { name })).toBeNull()
  },
}

export const InviteDialog: Story = {
  ...shown('/members'),
  name: 'Inviting a Member offers Factory, already on',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Invite' }))
    await expect(await screen.findByRole('switch', { name: 'Factory' })).toBeChecked()
  },
}

export const OnePerson: Story = {
  ...shown('/person/hp', { answers: { setRole: async () => {} } }),
  name: 'One person has their role, Factory and teams, and Escape leads back to Members',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('heading', { level: 1, name: 'Hải Phạm' })).toBeVisible()
    await expect(main.getByRole('link', { name: 'Members' })).toHaveAttribute('href', hrefTo('/members'))
    await expect(main.getByRole('button', { name: /^Role of Hải Phạm/ })).toBeVisible()
    await expect(main.queryByText(/issue/)).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe('/members'))
  },
}
export const OnePersonAtRest: Story = shown('/person/hp')
export const OnePersonAt320: Story = phone('one-person-at-rest', 320)

export const OneInvitation: Story = {
  ...shown('/invitation/one', { answers: invited }),
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('heading', { level: 1, name: 'design@example.test' })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Copy instructions' })).toBeVisible()
  },
}
export const ClosedInvitation: Story = {
  ...shown('/invitation/gone', { answers: invited }),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('This invitation is closed')).toBeVisible() },
}

export const Teams: Story = {
  ...shown('/teams'),
  name: 'A team opens its settings, and its crumb leads back to Teams',
  play: async ({ canvasElement }) => {
    const team = getState().teams.find(one => one.joined && !one.archived)!
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByText(team.name))
    await waitFor(() => expect(getRoute().path).toBe('/settings/teams/' + team.id))
    await expect(canvas.queryByText('Triage')).toBeNull()
    const main = within(canvas.getByRole('main'))
    await userEvent.click(await main.findByRole('link', { name: 'Teams' }))
    await waitFor(() => expect(getRoute().path).toBe('/teams'))
  },
}
export const TeamsOnAPhone: Story = phone('teams')
export const NoTeams: Story = {
  ...shown('/teams', { setup: () => update({ teams: [] }) }),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('No teams yet')).toBeVisible() },
}
export const OneTeam: Story = shown('/settings/teams/cl')

export const Import: Story = shown('/settings/import')
export const ImportMap: Story = shown('/settings/import/map')
export const ImportResults: Story = shown('/settings/import/results')
export const ImportForAMember: Story = {
  ...shown('/settings/import', { role: 'Member' }),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('Only the workspace owner can import.')).toBeVisible() },
}

export const AiAndAgents: Story = {
  ...shown('/settings/agents'),
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('heading', { level: 1, name: 'AI & agents' })).toBeVisible()
    await expect(main.queryByText(/issue/)).toBeNull()
  },
}
export const Documents: Story = shown('/settings/documents')
export const SoftwareFactory: Story = shown('/settings/factory')

export const SearchSettings: Story = {
  ...shown('/settings/preferences'),
  name: 'Search finds a choice by its name, Enter opens its page, and Escape clears',
  play: async ({ canvasElement }) => {
    const menu = await side(canvasElement)
    await userEvent.keyboard('/')
    const field = menu.getByRole('searchbox', { name: 'Search settings' })
    await expect(field).toHaveFocus()
    await userEvent.keyboard('time zone')
    await expect(menu.getAllByRole('link').map(one => one.textContent)).toEqual(['Back to Factory', 'General', 'Time zone'])
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().path).toBe('/settings/workspace'))
    await expect(field).toHaveValue('')
    await userEvent.type(field, 'default home view xyz')
    await expect(await menu.findByText('No settings match “default home view xyz”.')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect(field).toHaveValue('')
    await userEvent.keyboard('{Escape}')
    await expect(field).not.toHaveFocus()
  },
}

export const ThereAndBack: Story = {
  ...shown('/factory/invoices/work-orders'),
  name: 'From a Factory list to Members and back keeps the sidebar’s width and returns to the same list',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const width = (await canvas.findByRole('complementary', { name: 'Factory' })).getBoundingClientRect().width
    navigate('/members')
    const aside = await canvas.findByRole('complementary', { name: 'Settings' })
    await expect(aside.getBoundingClientRect().width).toBe(width)
    await userEvent.click(within(aside).getByRole('link', { name: 'Back to Factory' }))
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/work-orders'))
  },
}

export const SeveralWorkspaces: Story = {
  ...shown('/settings/preferences', { setup: () => update(s => ({ workspaces: [{ id: s.session.workspace, name: s.workspace.name, initials: 'KC', current: true }, { id: 'second', name: 'Tran Advisory', initials: 'TA' }] })) }),
  name: 'A person with several workspaces switches from the name on top',
  play: async ({ canvasElement }) => {
    await userEvent.click((await side(canvasElement)).getByRole('button', { name: /Switch workspace$/ }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Switch workspace' })).toBeVisible())
  },
}
