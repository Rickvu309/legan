import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, ComputerSharing, Team } from '../../../../shared/index.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { ApiError, api } from '../../lib/remote/index.ts'
import { update, type AppState } from '../../lib/store.ts'
import { BUILDS_ONLY, RISKS, TRUST } from './sharingFacts.ts'

const meta = {
  title: 'Pages/Who a computer is for',
  id: 'pages-sharing',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Role = NonNullable<AppState['workspace']['role']>

const SEEN = '2027-01-01T08:59:00.000Z'
const ASKED = '2027-01-01T09:00:00.000Z'
const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' } as const
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null } as const
const MAY_ALL = { share: true, pause: true, limit: true, remove: true, answer: false }
const FULL: Computer = {
  id: 'mach_box', name: 'Build box', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: SEEN, pausedAt: null, atOnce: 2, agents: [CLAUDE, CODEX],
  repos: [], commands: true, runnerVersion: '0.3.0', updateAvailable: false,
}
const work = (changes: Partial<Computer> = {}): Computer => ({ id: 'mach_desk', name: 'Team desk', status: 'online', agents: [{ ...CLAUDE }, { ...CODEX }], ...changes } as unknown as Computer)
const TEAM = { kind: 'team', team: 'mkt', teamName: 'Advisory' } as const
const SOURCES = [{ agent: 'claude', kind: 'key', ready: true }, { agent: 'codex', kind: 'local', ready: true }] as const
const request = (kind: 'team' | 'workspace' = 'team') => ({ kind, team: kind === 'team' ? 'mkt' : null, teamName: kind === 'team' ? 'Advisory' : null, requestedAt: ASKED })
const sharing = (changes: ComputerSharing): ComputerSharing => ({ audience: { kind: 'person', team: null, teamName: null }, connectedBy: 'mv', may: MAY_ALL, shareRequest: null, shareBlock: null, shareSources: [...SOURCES], ...changes })

const OWN_PERSONAL = { ...FULL, ...sharing({ shareMode: 'set', mayMakePersonal: true }) }
const MEMBER_PERSONAL = { ...FULL, ...sharing({ shareMode: 'request', mayMakePersonal: true, may: { ...MAY_ALL, limit: true } }) }
const MEMBER_ASKED = { ...MEMBER_PERSONAL, shareRequest: request() }
const LAN_ASKS = work({ id: 'mach_lan', name: 'Lan’s workstation', ...sharing({ connectedBy: 'ln', may: { share: false, pause: false, limit: false, remove: false, answer: true }, shareRequest: request() }) })
const SHARED_FOR_ADMIN = work({ pausedAt: null, atOnce: 2, ...sharing({ audience: TEAM, connectedBy: 'ln', shareMode: 'set', mayMakePersonal: false }) })
const SHARED_MINE_MEMBER = { ...FULL, ...sharing({ audience: TEAM, shareMode: null, mayMakePersonal: true, may: { share: true, pause: true, limit: false, remove: true, answer: false } }) }
const SHARED_FOR_TEAMMATE = work({ audience: { kind: 'team', teamName: 'Advisory' } })
const SHARED_FOR_EVERYONE = work({ id: 'mach_all', name: 'Office server', status: 'offline', audience: { kind: 'workspace', teamName: null } })
const LEFT_BEHIND = work({ pausedAt: null, atOnce: 1, ...sharing({ audience: { kind: 'workspace', teamName: null }, connectedBy: null, shareMode: 'set', mayMakePersonal: false, keepsSharing: { code: 'computer_stays_shared', text: 'This computer stays shared. Remove it and connect it again to use it for one person.' } }) })
const BLOCK = { code: 'shared_account', text: 'A shared computer needs an AI address with a key or a local model. The person who connected it can run ~/.legan/bin/legan source add on this computer.' }

const NEEDS_ADDRESS = 'The person who connected this computer needs to add an AI address with a key or a local model.'
const ADD_ADDRESS = 'Add an AI address with a key or a local model. Run this on the computer.'
const LONG_TEAM = 'Client advisory and cross-border regulatory compliance working group'
const LONG_COMPUTER = 'Máy trạm của Phòng Thiết kế và Truyền thông Nguyễn Thị Phương Thảo, tầng mười bốn'
const manyTeams = (): Team[] => Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, name: i === 7 ? LONG_TEAM : `Team ${String(i + 1).padStart(2, '0')}`, key: `T${i}`, icon: 'teamClient', description: '', lead: null, members: ['mv'], joined: true, pinned: false, created: 'Nov 4' }))

const as = (role: Role, computers: Computer[], extra: Partial<AppState> = {}) => () => update(s => ({ workspace: { ...s.workspace, role, isShared: true }, computers, agentAccounts: [], agentRuns: [], ...extra }))
const one = (role: Role, computer: Computer, extra: Partial<AppState> = {}) => page(`/router/computer/${computer.id}`, { setup: as(role, [computer], extra) })

type Machines = ReturnType<typeof api>['machines']
function stubbing<K extends keyof Machines>(name: K, stub: Machines[K]) {
  return () => {
    const machines = api().machines
    const before = machines[name]
    machines[name] = stub
    return () => { machines[name] = before }
  }
}
const sent: unknown[] = []
const records = stubbing('setAudience', async (_id, audience) => { sent.push(audience) })

const section = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: 'Who is it for?' }))
const dialog = async () => within(await screen.findByRole('dialog'))

export const OnlyYou: Story = {
  ...one('Owner', OWN_PERSONAL),
  name: 'One computer, only yours, in a workspace with others',
  play: async ({ canvasElement }) => {
    const who = await section(canvasElement)
    await expect(who.getByText('Only you')).toBeVisible()
    await expect(who.getByRole('button', { name: 'Share' })).toBeVisible()
  },
}

export const OwnerShares: Story = {
  ...one('Owner', OWN_PERSONAL),
  beforeEach: records,
  name: 'The Owner shares a computer with a team',
  play: async ({ canvasElement }) => {
    sent.length = 0
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Share' }))
    const d = await dialog()
    await expect(d.getByText(TRUST)).toBeVisible()
    for (const risk of RISKS) await expect(d.getByText(risk)).toBeVisible()
    await expect(d.getByText(BUILDS_ONLY)).toBeVisible()
    await expect(d.getByRole('radio', { name: 'A team' })).toBeChecked()
    await expect(d.getByRole('button', { name: /^Team: / })).toBeVisible()
    await userEvent.click(d.getByRole('radio', { name: /^Everyone in/ }))
    await expect(d.queryByRole('button', { name: /^Team: / })).toBeNull()
    await userEvent.click(d.getByRole('radio', { name: 'A team' }))
    await userEvent.click(d.getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(sent).toEqual([{ kind: 'team', team: 'mkt' }]))
  },
}

export const ShareDialog: Story = {
  ...one('Member', MEMBER_PERSONAL),
  name: 'The dialog, for a Member who asks',
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Share' }))
    const d = await dialog()
    await expect(d.getByText(TRUST)).toBeVisible()
    for (const risk of RISKS) await expect(d.getByText(risk)).toBeVisible()
    await expect(d.getByText(BUILDS_ONLY)).toBeVisible()
    await expect(d.getByRole('button', { name: 'Ask to share' })).toBeEnabled()
  },
}

export const MemberAsks: Story = {
  ...one('Member', MEMBER_PERSONAL),
  name: 'A Member asks to share their computer',
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Share' }))
    const d = await dialog()
    await userEvent.click(d.getByRole('radio', { name: 'Everyone in Kestrel Co' }))
    await expect(d.getByRole('button', { name: 'Ask to share' })).toBeEnabled()
    await expect(d.getByText('It stays only yours until the Owner or an Admin says yes.')).toBeVisible()
  },
}

export const MemberAsked: Story = {
  ...one('Member', MEMBER_ASKED),
  name: 'A Member asked, and waits for a yes',
  play: async ({ canvasElement }) => {
    const who = await section(canvasElement)
    await expect(who.getByText('You asked to share this with the Advisory team.')).toBeVisible()
    await expect(who.getByText('Waiting for the Owner or an Admin')).toBeVisible()
    await expect(who.getByRole('button', { name: 'Take back' })).toBeVisible()
    await expect(who.queryByRole('button', { name: 'Share' })).toBeNull()
  },
}

export const AdminAnswers: Story = {
  ...one('Admin', LAN_ASKS),
  name: 'An Admin sees a request on the computer’s page',
  play: async ({ canvasElement }) => {
    const who = await section(canvasElement)
    await expect(who.getByText('Only Lan Nguyễn')).toBeVisible()
    await expect(who.getByText('Waiting for you')).toBeVisible()
    await expect(who.getByText('Lan Nguyễn wants to share this computer with the Advisory team.')).toBeVisible()
    await expect(who.getByRole('button', { name: 'Allow: Lan’s workstation' })).toBeEnabled()
    await expect(within(canvasElement).queryByRole('region', { name: 'Repositories' })).toBeNull()
    await expect(canvasElement.querySelector('.s-backlink')).toHaveTextContent('Router')
    await expect(canvasElement.querySelector('.s-backlink')!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24)
  },
}

export const RequestBlocked: Story = {
  ...one('Admin', { ...LAN_ASKS, shareBlock: BLOCK }),
  name: 'A request that can’t be allowed yet shows the one thing to fix',
  play: async ({ canvasElement }) => {
    const who = await section(canvasElement)
    await expect(who.getByText(NEEDS_ADDRESS)).toBeVisible()
    const fix = who.getByText(NEEDS_ADDRESS).parentElement!
    await expect(fix.textContent.split('~/.legan/bin/legan source add')).toHaveLength(2)
    await expect(who.getByText('~/.legan/bin/legan source add')).toBeVisible()
    await expect(who.getByRole('button', { name: 'Allow: Lan’s workstation' })).toHaveAttribute('aria-disabled', 'true')
  },
}

export const RequestChanged: Story = {
  ...one('Admin', LAN_ASKS),
  beforeEach: stubbing('answerAudience', async () => { throw new ApiError({ code: 'sharing_request_changed', status: 409, message: 'The sharing request changed. Read it again before answering.' }) }),
  name: 'A request that changed before the answer',
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Allow: Lan’s workstation' }))
    const d = await dialog()
    await expect(d.getByText('People on the Advisory team can run builds here.')).toBeVisible()
    for (const risk of RISKS) await expect(d.getByText(risk)).toBeVisible()
    await expect(d.getByText(TRUST)).toBeVisible()
    await userEvent.click(d.getByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(screen.getByText('The sharing request changed. Read it again before answering.')).toBeVisible())
  },
}

export const SharedForAdmin: Story = {
  ...one('Admin', SHARED_FOR_ADMIN),
  name: 'An Admin manages a team’s computer they didn’t connect',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('For the Advisory team. Online.')).toBeVisible()
    await expect(canvasElement.querySelector('.s-backlink')).toHaveTextContent('Shared computers')
    await expect(c.getByRole('switch', { name: 'Take new work' })).toBeVisible()
    await expect(c.getByRole('button', { name: /^Jobs at once: / })).toBeVisible()
    await expect((await section(canvasElement)).getByRole('button', { name: 'Change' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Remove' })).toBeVisible()
    await expect(c.queryByText(/Accounts|Repositories|sign in/i)).toBeNull()
  },
}

export const AdminChanges: Story = {
  ...one('Admin', SHARED_FOR_ADMIN, { teams: manyTeams() }),
  name: 'An Admin chooses among 20 teams',
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Change' }))
    const d = await dialog()
    await expect(d.queryByRole('radio', { name: 'Only you' })).toBeNull()
    await expect(d.queryByText(BUILDS_ONLY)).toBeNull()
    await userEvent.click(d.getByRole('button', { name: /^Team/ }))
    await expect((await screen.findAllByText(LONG_TEAM)).at(-1)).toBeVisible()
  },
}

export const Refused: Story = {
  ...one('Owner', OWN_PERSONAL),
  beforeEach: stubbing('setAudience', async () => { throw new ApiError({ code: 'shared_platform', status: 422, message: 'Only Linux computers can be shared.' }) }),
  name: 'Sharing refused, in the server’s words',
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Share' }))
    const d = await dialog()
    await userEvent.click(d.getByRole('button', { name: 'Share' }))
    await expect(await d.findByRole('alert')).toHaveTextContent('Only Linux computers can be shared.')
  },
}

export const FixFirst: Story = {
  ...one('Owner', { ...OWN_PERSONAL, shareBlock: BLOCK }),
  name: 'Sharing waits for one thing to fix',
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Share' }))
    const d = await dialog()
    await expect(d.getByText(ADD_ADDRESS)).toBeVisible()
    await expect(d.getByRole('button', { name: /^Copy/ })).toBeVisible()
    await expect(d.getByRole('button', { name: 'Share' })).toHaveAttribute('aria-disabled', 'true')
  },
}

export const MemberConnectedShared: Story = {
  ...one('Member', SHARED_MINE_MEMBER),
  name: 'The Member who connected a shared computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const who = await section(canvasElement)
    await expect(who.getByText('The Advisory team')).toBeVisible()
    await expect(who.queryByRole('button', { name: 'Change' })).toBeNull()
    await expect(c.getByRole('link', { name: 'Shared computers' })).toBeVisible()
    await expect(c.getAllByText(/^Version .*Builds here\.$/)).toHaveLength(2)
    await expect(c.queryByText(/Ready for documents and chats/)).toBeNull()
    await userEvent.click(who.getByRole('button', { name: 'Use it only for me' }))
    const warning = within(await screen.findByRole('alertdialog'))
    await waitFor(() => expect(warning.getByText('Other people’s waiting and running work stops immediately.')).toBeVisible())
    await waitFor(() => expect(warning.getByText('Their finished work stays.')).toBeVisible())
    await waitFor(() => expect(warning.getByText('Only you can use this computer from now on.')).toBeVisible())
    await expect(c.queryByRole('button', { name: /^Jobs at once: / })).toBeNull()
  },
}

export const TeammateUses: Story = {
  ...one('Member', SHARED_FOR_TEAMMATE),
  name: 'A teammate who may only use it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('For the Advisory team. Online.')).toBeVisible()
    await expect(c.getByText('Claude Code')).toBeVisible()
    await expect(c.queryByRole('region', { name: 'Who is it for?' })).toBeNull()
    await expect(c.queryAllByRole('button').filter(button => button.closest('.s-page'))).toHaveLength(0)
  },
}

export const Outsider: Story = {
  ...page('/router/computer/mach_desk', { setup: as('Member', []) }),
  name: 'Somebody outside the team doesn’t see it',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Computer not found')).toBeVisible()
  },
}

export const StaysShared: Story = {
  ...one('Owner', LEFT_BEHIND),
  name: 'A shared computer whose person left',
  play: async ({ canvasElement }) => {
    const who = await section(canvasElement)
    await expect(who.getByText('This computer stays shared. Remove it and connect it again to use it for one person.')).toBeVisible()
    await expect(who.queryByRole('button', { name: 'Change' })).toBeNull()
  },
}

export const RouterList: Story = {
  ...page('/router', { setup: as('Owner', [OWN_PERSONAL, LAN_ASKS, SHARED_FOR_ADMIN, SHARED_FOR_EVERYONE]) }),
  name: 'Router, shared computers and a request for the Owner',
  play: async ({ canvasElement }) => {
    const shared = within(await within(canvasElement).findByRole('region', { name: 'Shared computers' }))
    const rows = [...within(canvasElement).getByRole('region', { name: 'Shared computers' }).querySelectorAll('.setlist-row')]
    await expect(rows[0]).toHaveTextContent('Waiting for you')
    await expect(rows[0]).toHaveTextContent('Lan Nguyễn wants to share Lan’s workstation with the Advisory team')
    await expect(shared.getByText('For the Advisory team. Claude Code, Codex.')).toBeVisible()
    await expect(shared.getByText('For everyone. Claude Code, Codex.')).toBeVisible()
    const mine = within(within(canvasElement).getByRole('region', { name: 'My computers' }))
    await expect(mine.getByText('Build box')).toBeVisible()
    await expect(mine.queryByText('Lan’s workstation')).toBeNull()
    within(canvasElement).getByRole('region', { name: 'Shared computers' }).scrollIntoView({ block: 'center' })
  },
}

export const RouterListTeammate: Story = {
  ...page('/router', { setup: as('Member', [MEMBER_PERSONAL, SHARED_FOR_TEAMMATE, SHARED_FOR_EVERYONE]) }),
  name: 'Router, shared computers for a teammate',
  play: async ({ canvasElement }) => {
    const shared = within(await within(canvasElement).findByRole('region', { name: 'Shared computers' }))
    await expect(shared.getByText('Team desk')).toBeVisible()
    await expect(shared.queryByRole('button')).toBeNull()
    within(canvasElement).getByRole('region', { name: 'Shared computers' }).scrollIntoView({ block: 'center' })
  },
}

export const RouterListLong: Story = {
  ...page('/router', { setup: as('Owner', [OWN_PERSONAL, { ...LAN_ASKS, name: LONG_COMPUTER }, { ...SHARED_FOR_ADMIN, audience: { kind: 'team', team: 't7', teamName: LONG_TEAM } }]) }),
  name: 'Router, shared computers with long names',
  play: async ({ canvasElement }) => {
    const row = await within(canvasElement).findByText(`For the ${LONG_TEAM} team. Claude Code, Codex.`)
    await expect(row).toBeVisible()
    row.scrollIntoView({ block: 'center' })
  },
}

export const RequestLong: Story = {
  ...one('Admin', { ...LAN_ASKS, name: LONG_COMPUTER, shareBlock: BLOCK, shareRequest: { ...request(), teamName: LONG_TEAM } }),
  name: 'A request with long names and one thing to fix',
  play: async ({ canvasElement }) => {
    const who = await section(canvasElement)
    await expect(who.getByText(NEEDS_ADDRESS)).toBeVisible()
    await expect(who.getByRole('button', { name: `Allow: ${LONG_COMPUTER}` })).toHaveAttribute('aria-disabled', 'true')
  },
}

const fits = (id: string, says: RegExp): Story['play'] => async ({ canvasElement }) => {
  const { doc } = await frameReady(canvasElement, id, found => says.test(found.body.textContent))
  await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  const decline = doc.querySelector('[aria-label^="Not now:"]')!.getBoundingClientRect()
  const approve = doc.querySelector('[aria-label^="Allow:"]')!.getBoundingClientRect()
  await expect(approve.top).toBe(decline.top)
  await expect(approve.left - decline.right).toBeLessThanOrEqual(12)
  await expect(approve.left).toBeGreaterThan(decline.right)
  for (const control of doc.querySelectorAll(':is(.setlist-control, .setlist-text, .share-fix)')) {
    const { left, right } = control.getBoundingClientRect()
    await expect(left).toBeGreaterThanOrEqual(0)
    await expect(right, control.textContent).toBeLessThanOrEqual(320)
  }
}

export const RouterListAt320: Story = { ...inFrame('pages-sharing--router-list-long', 320, 'Router at 320 pixels'), name: 'Router, shared computers at 320 px', play: fits('pages-sharing--router-list-long', /wants to share/) }
export const RequestAt320: Story = { ...inFrame('pages-sharing--request-long', 320, 'A request at 320 pixels'), name: 'A request at 320 px', play: fits('pages-sharing--request-long', /wants to share/) }

export const ShareKeys: Story = {
  ...one('Owner', { ...OWN_PERSONAL, name: LONG_COMPUTER }, { teams: manyTeams().slice(7) }),
  name: 'Choose a team with the arrow keys and check a long name',
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Share' }))
    const d = await dialog()
    const team = d.getByRole('radio', { name: 'A team' })
    await waitFor(() => expect(team).toHaveFocus())
    await userEvent.keyboard('{ArrowUp}')
    await expect(d.getByRole('radio', { name: 'Only you' })).toBeChecked()
    await expect(d.queryByText(TRUST)).toBeNull()
    await userEvent.keyboard('{ArrowDown}')
    await expect(team).toBeChecked()
    const picker = d.getByRole('button', { name: `Team: ${LONG_TEAM}` })
    await expect(picker).toBeVisible()
    await expect(picker.scrollWidth).toBeLessThanOrEqual(picker.clientWidth)
    await userEvent.tab()
    await expect(picker).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('menu', { name: 'Team' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(picker).toHaveFocus())
  },
}

export const NoTeam: Story = {
  ...one('Member', MEMBER_PERSONAL, { teams: [] }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Share' }))
    const d = await dialog()
    await expect(d.getByRole('radio', { name: /^Everyone in/ })).toBeChecked()
    await userEvent.click(d.getByRole('radio', { name: 'A team' }))
    await expect(d.getByText(/You’re not on a team yet/)).toBeVisible()
    await expect(d.getByRole('button', { name: 'Ask to share' })).toHaveAttribute('aria-disabled', 'true')
  },
}

export const AllowRequest: Story = {
  ...one('Admin', { ...LAN_ASKS, shareRequest: request('workspace') }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: /^Allow:/ }))
    const d = await dialog()
    await expect(d.getByText('Everyone in Kestrel Co can run builds here.')).toBeVisible()
    await expect(d.getByText(BUILDS_ONLY)).toBeVisible()
    for (const risk of RISKS) await expect(d.getByText(risk)).toBeVisible()
  },
}

export const SharingBusy: Story = {
  ...one('Owner', OWN_PERSONAL),
  beforeEach: stubbing('setAudience', () => new Promise(() => {})),
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Share' }))
    const d = await dialog()
    const send = d.getByRole('button', { name: 'Share' })
    await userEvent.click(send)
    await expect(send).toHaveAttribute('aria-busy', 'true')
    await expect(d.getByRole('radio', { name: 'A team' })).toBeDisabled()
  },
}

export const Paused: Story = {
  ...page('/router', { setup: as('Owner', [{ ...SHARED_FOR_ADMIN, name: 'M', pausedAt: SEEN }, SHARED_FOR_EVERYONE]) }),
  play: async ({ canvasElement }) => {
    const shared = await within(canvasElement).findByRole('region', { name: 'Shared computers' })
    await expect(within(shared).getByText('Paused')).toBeVisible()
    await expect(within(shared).getByText('Offline')).toBeVisible()
    shared.scrollIntoView({ block: 'center' })
  },
}

export const PausedDetail: Story = {
  ...one('Admin', { ...SHARED_FOR_ADMIN, pausedAt: SEEN }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('For the Advisory team. Paused.')).toBeVisible()
    await expect(c.getByRole('switch', { name: 'Take new work' })).not.toBeChecked()
    await expect(c.getByText('Paused. Running work finishes. Nothing new starts here.')).toBeVisible()
  },
}

export const OwnerStopsSharing: Story = {
  ...one('Owner', { ...OWN_PERSONAL, audience: TEAM }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await section(canvasElement)).getByRole('button', { name: 'Change' }))
    const d = await dialog()
    await userEvent.click(d.getByRole('radio', { name: 'Only you' }))
    await expect(d.getByText('Other people’s waiting and running work stops immediately.')).toBeVisible()
    await expect(d.getByText('Their finished work stays.')).toBeVisible()
    await expect(d.getByText('Only you can use this computer from now on.')).toBeVisible()
    await expect(d.getByRole('button', { name: 'Use it only for me' })).toBeEnabled()
    await expect(d.queryByText(TRUST)).toBeNull()
  },
}

export const DecliningRequest: Story = {
  ...one('Admin', LAN_ASKS),
  beforeEach: stubbing('answerAudience', () => new Promise(() => {})),
  play: async ({ canvasElement }) => {
    const who = await section(canvasElement)
    const decline = who.getByRole('button', { name: /^Not now:/ })
    await userEvent.click(decline)
    await expect(decline).toHaveAttribute('aria-busy', 'true')
    await expect(who.getByRole('button', { name: /^Allow:/ })).toBeDisabled()
  },
}
