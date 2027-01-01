import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, AiSource, Computer, Team } from '../../../../shared/index.ts'
import { ApiError, api } from '../../lib/remote/index.ts'
import { getState, update } from '../../lib/store.ts'
import { pageMain } from '../../design-system/testing/pageMain.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Router worst case', id: 'pages-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const FIRST: Computer = {
  id: 'first', name: 'Winter catalogue and spring collection design team laptop number one', os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, repos: [], runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const SECOND: Computer = { ...FIRST, id: 'second', name: FIRST.name.replace(/one$/, 'two'), os: 'Ubuntu 24.04' }
const signIn = (machine: string): AgentAccount => ({
  id: `${machine}-claude`, machine, agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready', connectedAt: ago(9000), checkedAt: ago(0), expiresAt: null,
})
const ADDRESS: AiSource = { id: 'asrc_drafts', machine: FIRST.id, agent: 'claude', name: 'Bản nháp tiếng Việt', kind: 'local', host: '127.0.0.1:8080', model: null, source: 'asrc_drafts', state: 'ready' }
const runOn = (machine: string, id: string, more: Partial<AgentRun> = {}): AgentRun => ({
  id, session: `ses-${id}`, requestId: null, issue: null, document: null, state: 'done', agent: 'claude', model: null, requestedModel: null, machine, requestedMachine: null, queuedReason: null, queuedCause: null,
  stopRequested: false, interrupted: false, lostWhile: null, sources: [], agentSessionId: null, question: null, text: null, error: null, reason: null, files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0,
  createdAt: ago(5), claimedAt: ago(5), lostAt: null, endedAt: ago(4), saving: false, notKept: false, ...more,
})
const TWINS: Computer[] = [{ ...FIRST, name: 'MacBook Pro' }, { ...SECOND, name: 'MacBook Pro' }]
const ITS_PAGE = `/router/computer/${FIRST.id}`

type Shown = { computers: Computer[]; accounts?: AgentAccount[]; addresses?: AiSource[]; runs?: AgentRun[]; pairingCode?: ReturnType<typeof api>['machines']['pairingCode'] }
const shows = ({ computers, accounts = [], addresses = [], runs = [], pairingCode }: Shown, path = '/router') => page(path, {
  setup: () => update(s => ({ computers, agentAccounts: accounts, aiSources: addresses, agentRuns: runs, hubs: [], computer: { ...s.computer, machine: computers[0]!.id, routes: {} } })),
  beforeEach: () => {
    const { machines } = api()
    const before = machines.pairingCode
    if (pairingCode) machines.pairingCode = pairingCode
    return () => { machines.pairingCode = before }
  },
})

const region = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('region', { name }))
const openChoice = async (canvasElement: HTMLElement, name: RegExp) => userEvent.click((await region(canvasElement, 'What goes where')).getByRole('button', { name }))
const openAdd = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(await pageMain(canvasElement)).findByRole('button', { name: 'Add computer' }))
  return screen.findByRole('dialog', { name: 'Add computer' })
}
const canBeRead = async (label: HTMLElement) => {
  if (label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight) return true
  await userEvent.hover(label)
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(label.textContent), { timeout: 3000 })
  return true
}

export const AccountKeepsItsName: Story = {
  ...shows({ computers: [FIRST], accounts: [signIn(FIRST.id)], addresses: [ADDRESS] }),
  name: 'An account in the menu keeps its name beside a computer with a long name',
  play: async ({ canvasElement }) => {
    await openChoice(canvasElement, /^Issues, chats and tools: /)
    const item = await screen.findByRole('menuitemradio', { name: /Bản nháp tiếng Việt/ })
    const label = item.querySelector<HTMLElement>('.menu-item-label')!
    await expect(label.clientWidth, 'the name keeps at least half of its width').toBeGreaterThanOrEqual(label.scrollWidth / 2)
    await expect(item.querySelector('.trail')!.getBoundingClientRect().right, 'the text after the name stays in its row').toBeLessThanOrEqual(item.getBoundingClientRect().right)
  },
}

export const ChosenComputerCanBeRead: Story = {
  ...shows({ computers: [FIRST, SECOND] }),
  name: 'The chosen default computer can be read to its end',
  play: async ({ canvasElement }) => {
    const chosen = (await region(canvasElement, 'What goes where')).getByRole('button', { name: `Default computer: ${FIRST.name}` })
    await expect(await canBeRead(chosen.querySelector<HTMLElement>('.sel-label')!), 'the chosen name is whole, or shows whole on hover').toBe(true)
  },
}

export const ComputersToDisconnectCanBeRead: Story = {
  ...shows({ computers: [FIRST, SECOND], accounts: [signIn(FIRST.id), signIn(SECOND.id)] }),
  name: 'Two long computer names can be told apart before an account is disconnected',
  play: async ({ canvasElement }) => {
    await userEvent.click((await region(canvasElement, 'My AI')).getByRole('button', { name: 'Actions for the Claude Code account' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Disconnect account' }))
    for (const { name } of [FIRST, SECOND]) {
      const item = await screen.findByRole('menuitem', { name })
      const label = item.querySelector<HTMLElement>('.menu-item-label')!
      await expect(await canBeRead(label), `${name} is whole, or shows whole on hover`).toBe(true)
      await userEvent.unhover(label)
    }
    await userEvent.click(screen.getByRole('menuitem', { name: SECOND.name }))
    const title = within(await screen.findByRole('alertdialog')).getByText(`Disconnect Claude Code on ${SECOND.name}?`)
    await expect(title.scrollWidth, 'the question shows the whole name').toBeLessThanOrEqual(title.clientWidth)
  },
}

export const EqualNamesToldApart: Story = {
  ...shows({ computers: TWINS }),
  name: 'Two computers with the same name are two different choices',
  play: async ({ canvasElement }) => {
    await openChoice(canvasElement, /^Default computer: /)
    const choices = await screen.findAllByRole('menuitemradio')
    await expect(choices).toHaveLength(2)
    await expect(new Set(choices.map(choice => choice.textContent)).size, 'choices that read differently').toBe(2)
  },
}

export const RefusedCommandSaysWhy: Story = {
  ...shows({ computers: [FIRST], pairingCode: async () => { throw new ApiError({ code: 'network', message: 'Legan can’t be reached right now. Check your connection, then try again.', status: 0 }) } }),
  name: 'Add computer shows the whole reason when it gets no command',
  play: async ({ canvasElement }) => {
    const reason = await within(await openAdd(canvasElement)).findByText(/^Couldn’t load a command\./)
    await expect(reason.scrollWidth, 'the reason is not cut').toBeLessThanOrEqual(reason.clientWidth)
    const text = reason.getBoundingClientRect(), box = reason.closest('[role=alert]')!.getBoundingClientRect()
    await expect(text.top, 'the reason starts inside its box').toBeGreaterThanOrEqual(box.top)
    await expect(text.bottom, 'the reason ends inside its box').toBeLessThanOrEqual(box.bottom)
  },
}

export const JoinedAmongMany: Story = {
  ...shows({ computers: Array.from({ length: 24 }, (_, i) => ({ ...FIRST, id: `desk-${i}`, name: `Desk ${i + 1}` })) }),
  name: 'Add computer shows the computer that just connected, also after 24 others',
  play: async ({ canvasElement }) => {
    const dialog = await openAdd(canvasElement)
    await within(dialog).findByText('Waiting for computer…')
    update(s => ({ computers: [...s.computers!, { ...SECOND, id: 'new', name: 'Ổ' }] }))
    const connected = await within(dialog).findByText('Connected')
    const body = dialog.querySelector('.dialog-body')!
    await waitFor(() => {
      const row = connected.getBoundingClientRect(), room = body.getBoundingClientRect()
      expect(row.top, 'the new computer is not above the part in view').toBeGreaterThanOrEqual(room.top)
      expect(row.bottom, 'the new computer is not below the part in view').toBeLessThanOrEqual(room.bottom)
      expect(dialog.querySelector('.pc-agents')!.getBoundingClientRect().bottom, 'what it can run is in view too').toBeLessThanOrEqual(room.bottom)
    })
    await expect(connected.closest('[role=status]'), 'a screen reader hears that it connected').not.toBeNull()
    const names = [...dialog.querySelectorAll('.pc-device .setlist-label')].map(label => label.textContent)
    await expect(names, 'the list keeps its order').toEqual([...Array.from({ length: 24 }, (_, i) => `Desk ${i + 1}`), 'Ổ'])
  },
}

export const LastSeenLongAgoSaysItsYear: Story = {
  ...shows({ computers: [{ ...FIRST, status: 'offline', lastSeenAt: ago(400 * 24 * 60), detailsOld: true }] }, ITS_PAGE),
  name: 'A computer last seen more than a year ago says in which year',
  play: async ({ canvasElement }) => {
    const year = String(new Date(ago(400 * 24 * 60)).getFullYear())
    await expect(await within(canvasElement).findByText(/Offline, last seen /), 'the line under the name').toHaveTextContent(year)
    await expect((await region(canvasElement, 'What it can run')).getByText(/^As of /), 'the date beside the details').toHaveTextContent(year)
  },
}

export const SandboxFixFitsItsSystem: Story = {
  ...shows({ computers: [{ ...FIRST, os: 'Fedora Linux 43 (Workstation Edition)', commands: false }] }, ITS_PAGE),
  name: 'A Fedora computer that can’t run commands gets no steps for Ubuntu',
  play: async ({ canvasElement }) => {
    await (await region(canvasElement, 'What it can run')).findByText('Can’t run commands')
    const steps = canvasElement.querySelector('.pc-fix')!
    await expect(steps, 'the steps name bubblewrap').toHaveTextContent(/bubblewrap/)
    await expect(steps, 'the steps say how').toHaveTextContent('with your system’s package manager')
    await expect(steps, 'the steps hold no command or text for another system').not.toHaveTextContent(/\bapt\b|Ubuntu/)
  },
}

export const RunningConversationHasItsName: Story = {
  ...shows({ computers: [FIRST], runs: [runOn(FIRST.id, 'turn', { state: 'running', endedAt: null, choice: { kind: 'thread', source: null, label: null, reason: 'default_agent', computer: 'your_default' } })] }, ITS_PAGE),
  name: 'The conversation with Legan has its name while it runs, as in What happened',
  play: async ({ canvasElement }) => {
    const row = (await region(canvasElement, 'Running now')).getByText('Running with Claude Code.').closest('.setlist-row')!
    await expect(row.querySelector('.setlist-label')).toHaveTextContent('Conversation with Legan')
  },
}

export const RemoveSaysWhichOfTwo: Story = {
  ...shows({ computers: TWINS }, ITS_PAGE),
  name: 'Remove computer says which of two computers with the same name goes',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Remove' }))
    const box = await screen.findByRole('alertdialog')
    await expect(box).toHaveTextContent('MacBook Pro')
    await expect(box, 'the question tells it from the other one').toHaveTextContent(TWINS[0]!.os)
  },
}

export const WhatHappenedSaysWhichOfTwo: Story = {
  ...shows({ computers: TWINS, runs: TWINS.map(({ id }) => runOn(id, `job-${id}`)) }),
  name: 'What happened tells two computers with the same name apart',
  play: async ({ canvasElement }) => {
    const notes = (await region(canvasElement, 'What happened')).getAllByText(/on MacBook Pro/)
    await expect(notes).toHaveLength(2)
    await expect(new Set(notes.map(note => note.textContent)).size, 'jobs that read differently').toBe(2)
  },
}

const LONG = 'Đội chăm sóc khách hàng doanh nghiệp khu vực miền Trung và Tây Nguyên'
const ABOUT = 'Answers every question of the business customers in the middle of the country within one working day'
const TEAM: Team = { id: 'long', name: LONG, key: 'CSKH', icon: 'teamClient', description: ABOUT, lead: null, members: [], joined: true, pinned: false, created: 'Jan 12' }
const HEADERS = ['task_title', 'customer_primary_contact_email_address', 'The day on which the customer first asked us to send a new quote for the whole order, as written in the old system']
const EMAIL = 'nguyenhoangphuongthaochamsockhachhangdoanhnghiep@congtytnhhthuongmaidichvu.example'

const teams = (path = '/settings/teams') => page(path, { setup: () => update(s => ({ teams: [...s.teams, TEAM] })) })
const linesOf = (box: Element) => {
  const words = document.createRange()
  words.selectNodeContents(box)
  return words.getBoundingClientRect()
}
const createTeam = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Create team' }))
  const dialog = await screen.findByRole('dialog', { name: 'Create team' })
  await waitFor(() => expect(dialog).toBeVisible())
  const d = within(dialog)
  return { name: d.getByRole('textbox', { name: 'Team name' }), key: d.getByRole('textbox', { name: 'Team identifier' }), create: () => userEvent.click(d.getByRole('button', { name: 'Create team' })) }
}

export const LongTeam: Story = { ...teams(), name: 'Teams, one with a long name and description' }

export const TeamFoundWithoutAccents: Story = {
  ...teams(),
  name: 'A Vietnamese team name is found without its accents',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Filter by name…' }), 'doi cham soc')
    await expect(within(c.getByRole('table', { name: 'Teams' })).getByText(LONG)).toBeVisible()
    await userEvent.type(c.getByRole('textbox', { name: 'Search settings' }), 'doi cham soc')
    await expect(within(c.getByRole('navigation', { name: 'Settings sections' })).getByText(LONG)).toBeVisible()
  },
}

export const TeamCanBeReadToItsEnd: Story = {
  ...teams(),
  name: 'A long team name and description show whole on hover',
  play: async ({ canvasElement }) => {
    const table = within(await within(canvasElement).findByRole('table', { name: 'Teams' }))
    for (const text of [LONG, ABOUT]) {
      await userEvent.hover(table.getByText(text))
      await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(text), { timeout: 3000 })
      await userEvent.unhover(table.getByText(text))
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    }
  },
}

export const LongTeamOnAPhone: Story = {
  ...inFrame('pages-worst-case--long-team', 360, 'Teams with a long name on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-worst-case--long-team', found => found.querySelector('.s-table')?.textContent.includes(LONG))
    const name = [...doc.querySelectorAll<HTMLElement>('.s-table .s-cell-title span')].findLast(part => part.textContent === LONG)!
    await expect(name.scrollWidth, 'the whole name is on the screen').toBeLessThanOrEqual(name.clientWidth)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

export const SidebarKeepsALongTeam: Story = {
  ...teams(),
  name: 'A long team name ends inside the Settings sidebar',
  play: async ({ canvasElement }) => {
    const nav = await within(canvasElement).findByRole('navigation', { name: 'Settings sections' })
    await expect(nav.scrollWidth, 'the list cannot be pushed sideways').toBeLessThanOrEqual(nav.clientWidth)
    await expect(within(nav).getByTitle(LONG)).toBeVisible()
    await userEvent.type(within(canvasElement).getByRole('textbox', { name: 'Search settings' }), 'x'.repeat(60))
    await expect(await within(nav).findByRole('status')).toHaveTextContent('No results for')
    await expect(nav.scrollWidth, 'a long search stays inside').toBeLessThanOrEqual(nav.clientWidth)
  },
}

export const IdentifierFromAVietnameseName: Story = {
  ...page('/settings/teams'),
  name: 'A Vietnamese team name gives an identifier that is accepted',
  play: async ({ canvasElement }) => {
    const { name, key, create } = await createTeam(canvasElement)
    await userEvent.type(name, 'Đội')
    await expect(key).toHaveValue('DOI')
    await create()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create team' })).toBeNull())
    await expect(getState().teams.find(team => team.name === 'Đội')?.key).toBe('DOI')
  },
}

export const RefusedTeamSaysWhy: Story = {
  ...page('/settings/teams'),
  name: 'A refused team says why at its field',
  play: async ({ canvasElement }) => {
    const { name, key, create } = await createTeam(canvasElement)
    const [taken] = getState().teams
    await userEvent.type(name, taken!.name)
    await create()
    await expect(name).toHaveAccessibleDescription('A team with this name exists')
    await userEvent.type(name, ' two')
    await userEvent.clear(key)
    await userEvent.type(key, taken!.key)
    await create()
    await expect(key).toHaveAccessibleDescription(`The identifier ${taken!.key} is already used`)
    await expect(key).toBeInvalid()
    await expect(name).not.toBeInvalid()
  },
}

const withoutAName = (type: string, name: string): Story => ({
  ...page(`/settings/templates/new?type=${type}`),
  name,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = await c.findByRole('textbox', { name: 'Name' })
    await userEvent.click(c.getByRole('button', { name: 'Save template' }))
    await expect(field).toHaveFocus()
    await expect(field).toHaveAccessibleDescription('Enter a template name')
  },
})
export const DocumentTemplateWithoutAName = withoutAName('document', 'A document template without a name leads back to the name')
export const IssueTemplateWithoutAName = withoutAName('issue', 'An issue template without a name leads back to the name')

export const ImportWithLongHeaders: Story = {
  ...page('/settings/import/map', { setup: () => update({ importDraft: { file: 'orders.csv', source: 'CSV file', headers: HEADERS, rows: [HEADERS.map(() => LONG)] } }) }),
  name: 'Map columns, long column names stay in their column',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('heading', { level: 1, name: 'Map columns' })
    for (const row of canvasElement.querySelectorAll('.s-maprow')) {
      const [header, value] = row.children
      await expect(linesOf(header!).right, 'the name ends before the first value').toBeLessThanOrEqual(value!.getBoundingClientRect().left)
      await expect(linesOf(header!).bottom, 'the name ends inside its row').toBeLessThanOrEqual(row.getBoundingClientRect().bottom)
    }
  },
}

export const ProfileSaysWhatAUsernameTakes: Story = {
  ...page('/settings/account'),
  name: 'Profile, a username with an accent and a name with an emoji',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const username = await c.findByRole('textbox', { name: 'Username' })
    await userEvent.clear(username)
    await userEvent.type(username, 'đức{Enter}')
    await expect(username).toHaveAccessibleDescription('Use at least 2 characters: a to z, 0 to 9, dots, dashes or underscores')
    const name = c.getByRole('textbox', { name: 'Full name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Linh 🌸{Enter}')
    await waitFor(() => expect(getState().people.find(p => p.id === getState().session.me)?.initials).toBe('L🌸'))
  },
}

export const LongMember: Story = {
  ...page('/settings/members', { setup: () => {
    const { people, session } = getState()
    const person = people.find(p => p.id !== session.me)!
    update({ people: people.map(p => p === person ? { ...p, name: LONG.replaceAll(' ', ''), email: EMAIL } : p) })
    return `/settings/members/${person.id}`
  } }),
  name: 'Member access, a name and an email that cannot break',
}

export const LongMemberOnAPhone: Story = {
  ...inFrame('pages-worst-case--long-member', 360, 'Member access with a long email on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-worst-case--long-member', found => found.querySelector('.s-user'))
    const panel = doc.querySelector('.s-panel')!
    await expect(panel.scrollWidth, 'the page cannot be pushed sideways').toBeLessThanOrEqual(panel.clientWidth)
  },
}

export const AutomationFoundWithoutAccents: Story = {
  ...page('/automations', { setup: () => update(s => ({ automations: s.automations.map((one, i) => i ? one : { ...one, name: 'Nhắc thanh toán hằng tuần', owner: s.session.me }) })) }),
  name: 'A Vietnamese automation is found without its accents',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByPlaceholderText('Find automations…'), 'nhac thanh toan')
    await expect(within(c.getByRole('table', { name: 'Automations' })).getByText('Nhắc thanh toán hằng tuần')).toBeVisible()
  },
}
