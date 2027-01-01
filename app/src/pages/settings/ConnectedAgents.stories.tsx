import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { agentCalls, lastAddress, Refused, type Connected, type Connection } from './agentConnections.ts'

const meta = {
  title: 'Pages/Settings connected agents',
  id: 'pages-connected-agents',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Calls = typeof agentCalls

const HOUR = 3600000
const DAY = 24 * HOUR
const ADDRESS = 'https://mcp.legan.app/mcp'
const ago = (ms: number) => new Date(Date.parse(STORY_NOW) - ms).toISOString()
const agent = (id: string, name: string, more: Partial<Connection> = {}): Connection =>
  ({ id, agent: name, isNamed: true, returnsTo: 'http://127.0.0.1:8123', level: 'act', projects: 'all', repositories: 'all', connectedAt: ago(3 * DAY), usedAt: ago(2 * HOUR), seen: `${id}-1`, ...more })

const PROJECTS = ['Client portal', 'Mobile app', 'Website', 'Year-end report'].map(name => ({ id: name.toLowerCase().replaceAll(' ', '-'), name }))
const REPOSITORIES = ['github.com/kestrel/portal', 'github.com/kestrel/website']
const CLAUDE = agent('claude', 'Claude Code')
const CODEX = agent('codex', 'Codex', { level: 'suggest', projects: ['client-portal', 'left-behind'], repositories: ['github.com/kestrel/portal'], connectedAt: ago(12 * DAY), usedAt: ago(5 * DAY) })
const CHATGPT = agent('chatgpt', 'ChatGPT', { level: 'read', projects: PROJECTS.map(({ id }) => id), repositories: [], connectedAt: ago(40 * DAY), usedAt: null })
const LOOKALIKE = agent('lookalike', 'Legan', { returnsTo: 'https://agent.example' })
const UNNAMED = agent('unnamed', 'tools.example', { isNamed: false, returnsTo: 'https://tools.example', connectedAt: ago(4 * DAY) })
const LONG = 'KestrelAgent'.padEnd(80, 'WithoutSpaces')
const listed = (...connections: Connection[]): Connected => ({ connections, projects: PROJECTS, repositories: REPOSITORIES })
const comeBack = () => {
  window.dispatchEvent(new Event('blur'))
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
}
const refused = (code: string, message = '') => new Refused({ code, message })

const calling = (calls: Partial<Calls>) => () => {
  const [before, known] = [{ ...agentCalls }, lastAddress.known]
  delete lastAddress.known
  Object.assign(agentCalls, { address: async () => ADDRESS, list: async () => listed(), ...calls })
  return () => {
    Object.assign(agentCalls, before)
    delete lastAddress.known
    if (known !== undefined) lastAddress.known = known
  }
}
const shown = (name: string, calls: Partial<Calls>, play?: Story['play'], path = '/settings/connected-agents'): Story =>
  ({ ...page(path, { now: atClock(STORY_NOW), beforeEach: calling(calls) }), name, ...(play && { play }) })
const of = (...connections: Connection[]) => ({ list: async () => listed(...connections) })
const dark = { globals: { theme: 'dark' } }

const opened = async (root: HTMLElement) => {
  const c = within(root)
  await c.findByRole('heading', { level: 1, name: 'Connected agents' })
  return c
}
const rowOf = (c: ReturnType<typeof within>, name: string) => c.getByText(name, { selector: '.setlist-label bdi' }).closest('.setlist-row') as HTMLElement
const choice = (dialog: ReturnType<typeof within>, group: string, name: string) => within(dialog.getByRole('radiogroup', { name: group })).getByRole('radio', { name })
const change = async (root: HTMLElement, name: string) => {
  const c = await opened(root)
  await userEvent.click(await c.findByRole('button', { name: new RegExp(`^Change ${name}\\.`) }))
  return { c, dialog: within(await screen.findByRole('dialog', { name: `Change what ${name} may do` })) }
}
const askToDisconnect = async (root: HTMLElement, name: string) => {
  const c = await opened(root)
  await userEvent.click(await c.findByRole('button', { name: new RegExp(`^Disconnect ${name}\\.`) }))
  return { c, dialog: within(await screen.findByRole('alertdialog', { name: `Disconnect ${name}?` })) }
}

export const AgentsNone = shown('None yet', {}, async ({ canvasElement }) => {
  const c = await opened(canvasElement)
  await expect(await c.findByText('No agents connected yet')).toBeVisible()
  await expect(c.getByText('Let an agent you run outside Legan, such as Claude Code or Codex, work in this workspace for you. You choose what it may do when you connect it, and you can change that here.')).toBeVisible()
  for (const text of [ADDRESS, `claude mcp add --transport http --scope user legan ${ADDRESS}`, `codex mcp add legan --url ${ADDRESS}`, `grok mcp add --transport http legan ${ADDRESS}`]) {
    await expect(c.getByRole('button', { name: `Copy ${text}` })).toBeVisible()
  }
})
export const AgentsNoneDark: Story = { ...AgentsNone, ...dark, name: 'None yet, dark' }

export const AgentsOne = shown('One', of(CLAUDE), async ({ canvasElement }) => {
  const c = await opened(canvasElement)
  await c.findByText('Claude Code', { selector: '.setlist-label bdi' })
  await expect(within(c.getByRole('navigation', { name: 'Settings sections' })).getByRole('link', { name: 'Connected agents' })).toHaveAttribute('aria-current', 'page')
  const row = within(rowOf(c, 'Claude Code'))
  for (const text of ['Act', 'All projects', 'All repositories', '127.0.0.1:8123', /^Connected .+\. Last used 2 hours ago\.$/]) await expect(row.getByText(text)).toBeVisible()
})

export const AgentsSeveral = shown('Several', of(CLAUDE, CODEX, CHATGPT), async ({ canvasElement }) => {
  const c = await opened(canvasElement)
  await c.findByText('Codex', { selector: '.setlist-label bdi' })
  const [codex, chat] = [within(rowOf(c, 'Codex')), within(rowOf(c, 'ChatGPT'))]
  await expect(codex.getByText('Suggest')).toBeVisible()
  await expect(codex.getByText('Projects: Client portal and 1 you can’t open now')).toBeVisible()
  await expect(codex.getByText('Repositories: github.com/kestrel/portal')).toBeVisible()
  await expect(chat.getByText('Projects: Client portal, Mobile app, and 2 more')).toBeVisible()
  await expect(chat.getByText('No repositories')).toBeVisible()
  await expect(chat.getByText(/Not used yet\.$/)).toBeVisible()
})
export const AgentsSeveralDark: Story = { ...AgentsSeveral, ...dark, name: 'Several, dark' }

export const AgentsAnyName = shown('A name the app chose, and none', of(LOOKALIKE, UNNAMED), async ({ canvasElement }) => {
  const c = await opened(canvasElement)
  await c.findByText('Legan', { selector: '.setlist-label bdi' })
  await expect(rowOf(c, 'Legan')).toHaveTextContent('Goes back to: agent.example')
  await expect(within(rowOf(c, 'tools.example')).getByText('The app gave no name, so this is where it goes back to.')).toBeVisible()
})

export const AgentsThirty = shown('Thirty', of(...Array.from({ length: 30 }, (_, n) => agent(`many-${n}`, ['Claude Code', 'Codex', 'ChatGPT'][n % 3]!, { connectedAt: ago((n + 1) * DAY) }))), async ({ canvasElement }) => {
  const c = await opened(canvasElement)
  await expect(await c.findAllByRole('button', { name: /^Disconnect / })).toHaveLength(30)
  const names = c.getAllByRole('button', { name: /^Disconnect / }).map(button => button.getAttribute('aria-label'))
  await expect(new Set(names).size).toBe(30)
})

export const AgentsLongNames = shown('Long names', {
  list: async () => ({
    connections: [agent('long', LONG, { projects: ['long'], repositories: ['long'] })],
    projects: [{ id: 'long', name: 'P'.repeat(120) }],
    repositories: ['long'],
  }),
}, async ({ canvasElement }) => {
  const c = await opened(canvasElement)
  await expect(await c.findByText(LONG)).toBeVisible()
  const panel = canvasElement.querySelector('.s-panel')!
  await expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth)
})

export const AgentsLoading = shown('Loading', { list: () => new Promise<never>(() => {}) })

const flaky = { list: fn<Calls['list']>(), change: fn<Calls['change']>(), disconnect: fn<Calls['disconnect']>() }
export const AgentsFailed: Story = {
  ...page('/settings/connected-agents', { now: atClock(STORY_NOW), beforeEach: [() => { flaky.list.mockReset().mockRejectedValueOnce(refused('network')).mockResolvedValue(listed(CLAUDE)) }, calling(flaky)] }),
  name: 'Not loaded, then loaded',
  play: async ({ canvasElement }) => {
    const c = await opened(canvasElement)
    await expect(await c.findByText('Couldn’t load your agents')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await expect(await c.findByRole('button', { name: /^Disconnect Claude Code/ })).toBeVisible()
  },
}

export const AgentsEndedElsewhere: Story = {
  ...page('/settings/connected-agents', { now: atClock(STORY_NOW), beforeEach: [() => { flaky.list.mockReset().mockResolvedValueOnce(listed(CLAUDE, CODEX)).mockResolvedValue(listed(CLAUDE)) }, calling(flaky)] }),
  name: 'One just ended elsewhere',
  play: async ({ canvasElement }) => {
    const c = await opened(canvasElement)
    await c.findByRole('button', { name: /^Disconnect Codex/ })
    comeBack()
    await expect(await c.findByText('No longer connected. It was disconnected somewhere else.')).toBeVisible()
    await expect(c.queryByRole('button', { name: /^(Change|Disconnect) Codex/ })).toBeNull()
    await expect(c.getByRole('button', { name: /^Disconnect Claude Code/ })).toBeVisible()
  },
}

const changing = (list: Connected, answer: (mock: typeof flaky.change) => unknown) => page('/settings/connected-agents', {
  now: atClock(STORY_NOW),
  beforeEach: [() => { flaky.list.mockReset().mockResolvedValue(list); answer(flaky.change.mockReset()) }, calling(flaky)],
})

export const AgentsChange: Story = {
  ...changing(listed(CODEX), mock => mock.mockResolvedValue('codex-2')),
  name: 'Change, what can’t be opened now stays chosen',
  play: async ({ canvasElement }) => {
    const { c, dialog } = await change(canvasElement, 'Codex')
    await expect(choice(dialog, 'What the app may do', 'Suggest')).toBeChecked()
    await expect(dialog.getByRole('checkbox', { name: 'Project you can’t open now' })).toBeChecked()
    await expect(dialog.getByRole('checkbox', { name: 'Client portal' })).toBeChecked()
    const save = dialog.getByRole('button', { name: 'Save changes' })
    await expect(save).toBeDisabled()
    await userEvent.click(choice(dialog, 'What the app may do', 'Read'))
    await userEvent.click(save)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(flaky.change).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'codex', seen: 'codex-1' }), { level: 'read', projects: ['client-portal', 'left-behind'], repositories: ['github.com/kestrel/portal'] })
    await expect(within(rowOf(c, 'Codex')).getByText('Read')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /^Change Codex/ }))
    const again = within(await screen.findByRole('dialog'))
    await userEvent.click(choice(again, 'What the app may do', 'Act'))
    await userEvent.click(again.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(flaky.change).toHaveBeenLastCalledWith(expect.objectContaining({ seen: 'codex-2' }), expect.objectContaining({ level: 'act' })))
  },
}

export const AgentsChangeLess: Story = {
  ...changing(listed(CLAUDE), mock => mock.mockResolvedValue('claude-2')),
  name: 'Change to chosen projects, repositories start empty',
  play: async ({ canvasElement }) => {
    const { dialog } = await change(canvasElement, 'Claude Code')
    await expect(choice(dialog, 'What the app may do', 'Full control')).not.toBeChecked()
    await userEvent.click(choice(dialog, 'Projects', 'Only chosen projects'))
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    await expect(dialog.getByRole('alert')).toHaveTextContent('Choose at least one project.')
    await expect(flaky.change).not.toHaveBeenCalled()
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Website' }))
    await expect(choice(dialog, 'Repositories', 'Only chosen repositories')).toBeChecked()
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(flaky.change).toHaveBeenLastCalledWith(expect.anything(), { level: 'act', projects: ['website'], repositories: [] }))
  },
}

export const AgentsChangeBack: Story = {
  ...changing(listed(CLAUDE, { ...CODEX, projects: ['website'] }), mock => mock.mockResolvedValue('codex-2')),
  name: 'Change to chosen projects and back to all',
  play: async ({ canvasElement }) => {
    const { c, dialog } = await change(canvasElement, 'Claude Code')
    await userEvent.click(choice(dialog, 'Projects', 'Only chosen projects'))
    await expect(choice(dialog, 'Repositories', 'Only chosen repositories')).toBeChecked()
    await userEvent.click(choice(dialog, 'Projects', 'All projects'))
    await expect(choice(dialog, 'Repositories', 'All repositories')).toBeChecked()
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(c.getByRole('button', { name: /^Change Codex/ }))
    const other = within(await screen.findByRole('dialog', { name: 'Change what Codex may do' }))
    await userEvent.click(choice(other, 'Projects', 'All projects'))
    await expect(other.getByRole('checkbox', { name: 'github.com/kestrel/portal' })).toBeChecked()
    await userEvent.click(other.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(flaky.change).toHaveBeenLastCalledWith(expect.anything(), { level: 'suggest', projects: 'all', repositories: ['github.com/kestrel/portal'] }))
  },
}

export const AgentsEndedWhileOpen: Story = {
  ...changing(listed(CLAUDE, CODEX), mock => mock.mockRejectedValue(refused('connection_gone', 'This agent isn’t connected anymore.'))),
  name: 'Ended elsewhere while its choices were open',
  play: async ({ canvasElement }) => {
    const { c, dialog } = await change(canvasElement, 'Codex')
    flaky.list.mockResolvedValue(listed(CLAUDE))
    await userEvent.click(choice(dialog, 'What the app may do', 'Read'))
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('This agent isn’t connected anymore.')
    await c.findByText('No longer connected. It was disconnected somewhere else.')
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(canvasElement.querySelector('.s-agent-list')).toHaveFocus())
  },
}

export const AgentsChangedElsewhere: Story = {
  ...changing(listed(CLAUDE), mock => mock.mockRejectedValue(refused('connection_changed', 'What this agent may do has changed since you opened this. Open it again, then choose.'))),
  name: 'Changed elsewhere since it was opened',
  play: async ({ canvasElement }) => {
    const { c, dialog } = await change(canvasElement, 'Claude Code')
    flaky.list.mockResolvedValue(listed({ ...CLAUDE, level: 'suggest', seen: 'claude-9' }))
    await userEvent.click(choice(dialog, 'What the app may do', 'Full control'))
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('What this agent may do has changed since you opened this. Open it again, then choose.')
    await waitFor(() => expect(within(rowOf(c, 'Claude Code')).getByText('Suggest')).toBeInTheDocument())
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  },
}

export const AgentsChangeDialog = shown('Change dialog', of(CODEX), async ({ canvasElement }) => { await change(canvasElement, 'Codex') })
export const AgentsChangeDialogDark: Story = { ...AgentsChangeDialog, ...dark, name: 'Change dialog, dark' }
export const AgentsDisconnectDialog = shown('Disconnect dialog', of(CLAUDE, CODEX), async ({ canvasElement }) => { await askToDisconnect(canvasElement, 'Claude Code') })

export const AgentsDisconnect: Story = {
  ...page('/settings/connected-agents', {
    now: atClock(STORY_NOW),
    beforeEach: [() => {
      flaky.list.mockReset().mockResolvedValue(listed(CLAUDE, CODEX))
      flaky.disconnect.mockReset().mockRejectedValueOnce(refused('network')).mockResolvedValue(null)
    }, calling(flaky)],
  }),
  name: 'Disconnect, at the second try',
  play: async ({ canvasElement }) => {
    const { c, dialog } = await askToDisconnect(canvasElement, 'Claude Code')
    await expect(flaky.disconnect).not.toHaveBeenCalled()
    await expect(dialog.getByText('Builds already on a computer go on. Orders waiting in line don’t start.')).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(dialog.getByText('Couldn’t disconnect it. Check your connection, then try again.')).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(c.queryByRole('button', { name: /^Disconnect Claude Code/ })).toBeNull())
    await expect(flaky.disconnect).toHaveBeenLastCalledWith('claude')
    await expect(c.queryByText('No longer connected. It was disconnected somewhere else.')).toBeNull()
    await waitFor(() => expect(canvasElement.querySelector('.s-agent-list')).toHaveFocus())
  },
}

const answers: { address?: (address: string | null) => void } = {}
export const AgentsClosed: Story = {
  ...page('/settings/connected-agents', { now: atClock(STORY_NOW), beforeEach: [() => { delete answers.address }, calling({ address: () => new Promise<string | null>(resolve => { answers.address = resolve }) })] }),
  name: 'Not open: no menu entry, no search hit, no page',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const nav = within(await c.findByRole('navigation', { name: 'Settings sections' }))
    const nowhere = async () => {
      await expect(nav.queryByRole('link', { name: 'Connected agents' })).toBeNull()
      await expect(c.queryByRole('heading', { level: 1, name: 'Connected agents' })).toBeNull()
    }
    await waitFor(() => expect(answers.address).toBeDefined())
    await nowhere()
    await expect(c.queryByText('Page not found')).toBeNull()
    answers.address!(null)
    await expect(await c.findByText('Page not found')).toBeVisible()
    await nowhere()
    await userEvent.type(c.getByRole('textbox', { name: 'Search settings' }), 'mcp')
    await expect(await nav.findByText('No results for “mcp”')).toBeVisible()
  },
}

const live = { address: fn<Calls['address']>() }
const settingsAt = (path: string, calls: Partial<Calls>, before: () => void) => page(path, { now: atClock(STORY_NOW), beforeEach: [before, calling({ ...live, ...calls })] })
const isClosedNow = async (root: HTMLElement) => {
  const c = within(root)
  await expect(await c.findByText('Page not found')).toBeVisible()
  await expect(c.queryByRole('link', { name: 'Connected agents' })).toBeNull()
  await expect(c.queryByRole('button', { name: /^(Copy|Change|Disconnect) / })).toBeNull()
}

export const AgentsTurnedOff: Story = {
  ...settingsAt('/settings/connected-agents', { list: flaky.list }, () => {
    live.address.mockReset().mockResolvedValue(ADDRESS)
    flaky.list.mockReset().mockResolvedValueOnce(listed(CLAUDE)).mockRejectedValue(refused('agents_closed'))
  }),
  name: 'Turned off while the page is open',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const button = await c.findByRole('button', { name: /^Change Claude Code/ })
    button.focus()
    comeBack()
    await isClosedNow(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Back to settings' })).toHaveFocus())
    await expect([flaky.list.mock.calls.length, live.address.mock.calls.length]).toEqual([2, 1])
  },
}

export const AgentsTurnedOffElsewhere: Story = {
  ...settingsAt('/settings/labels', {}, () => { live.address.mockReset().mockResolvedValueOnce(ADDRESS).mockResolvedValue(null) }),
  name: 'Turned off while another page is open',
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation', { name: 'Settings sections' }))
    await nav.findByRole('link', { name: 'Connected agents' })
    comeBack()
    await waitFor(() => expect(nav.queryByRole('link', { name: 'Connected agents' })).toBeNull())
    await expect(live.address).toHaveBeenCalledTimes(2)
  },
}

const NOT_NOW = 'Connecting agents to Legan isn’t open now, so nothing was changed.'
export const AgentsTurnedOffBehindDialog: Story = {
  ...settingsAt('/settings/connected-agents', { list: flaky.list, change: flaky.change }, () => {
    live.address.mockReset().mockResolvedValue(ADDRESS)
    flaky.list.mockReset().mockResolvedValueOnce(listed(CLAUDE)).mockRejectedValue(refused('agents_closed'))
    flaky.change.mockReset().mockRejectedValue(refused('agents_closed', NOT_NOW))
  }),
  name: 'Turned off while its choices are open',
  play: async ({ canvasElement }) => {
    const { c, dialog } = await change(canvasElement, 'Claude Code')
    await userEvent.click(choice(dialog, 'What the app may do', 'Read'))
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent(NOT_NOW)
    await waitFor(() => expect(c.getByText('Page not found')).toBeInTheDocument())
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(c.getByRole('button', { name: 'Back to settings' })).toHaveFocus())
  },
}

export const AgentsHeldEnter: Story = {
  ...changing(listed(CLAUDE), mock => mock.mockResolvedValue('claude-2')),
  name: 'Enter held down saves nothing',
  play: async ({ canvasElement }) => {
    const { dialog } = await change(canvasElement, 'Claude Code')
    await userEvent.click(choice(dialog, 'What the app may do', 'Read'))
    const save = dialog.getByRole('button', { name: 'Save changes' })
    const press = (repeat: boolean) => save.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }))
    await expect([press(true), press(false)]).toEqual([false, true])
    await expect(flaky.change).not.toHaveBeenCalled()
  },
}

const askedAgain = (name: string, again: (nav: ReturnType<typeof within>) => unknown): Story => ({
  ...settingsAt('/settings/labels', {}, () => { live.address.mockReset().mockRejectedValueOnce(refused('network')).mockResolvedValue(ADDRESS) }),
  name,
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation', { name: 'Settings sections' }))
    await waitFor(() => expect(live.address).toHaveBeenCalledTimes(1))
    await new Promise(resolve => setTimeout(resolve, 300))
    await expect(live.address).toHaveBeenCalledTimes(1)
    await expect(nav.queryByRole('link', { name: 'Connected agents' })).toBeNull()
    await again(nav)
    await expect(await nav.findByRole('link', { name: 'Connected agents' })).toBeVisible()
    await expect(live.address).toHaveBeenCalledTimes(2)
  },
})
export const AgentsAskedOnReturn = askedAgain('Not answered, asked again on return', () => comeBack())
export const AgentsAskedOnVisit = askedAgain('Not answered, asked again on the next page', nav => userEvent.click(nav.getByRole('link', { name: 'Templates' })))

export const AgentsFound = shown('Found by search', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const nav = within(await c.findByRole('navigation', { name: 'Settings sections' }))
  await nav.findByRole('link', { name: 'Connected agents' })
  await userEvent.type(c.getByRole('textbox', { name: 'Search settings' }), 'mcp')
  await expect(nav.getByRole('link', { name: 'Connected agents' })).toBeVisible()
  await expect(nav.queryByRole('link', { name: 'Labels' })).toBeNull()
}, '/settings/labels')

const phone = (id: string, name: string, ready: string): Story => ({
  ...inFrame(id, 390, name),
  name,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => found.body.textContent!.includes(ready))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
})
const severalPhone = phone('pages-connected-agents--agents-several', 'Several, phone', 'Not used yet')
export const AgentsSeveralPhone: Story = {
  ...severalPhone,
  play: async context => {
    await severalPhone.play!(context)
    const row = context.canvasElement.querySelector('iframe')!.contentDocument!.querySelector('.s-agent-list .setlist-row')!
    const [text, control] = ['.setlist-text', '.setlist-control'].map(part => row.querySelector(part)!.getBoundingClientRect()) as [DOMRect, DOMRect]
    await expect(control.top).toBeGreaterThanOrEqual(text.bottom)
  },
}
export const AgentsNonePhone = phone('pages-connected-agents--agents-none', 'None yet, phone', 'No agents connected yet')
export const AgentsChangePhone = phone('pages-connected-agents--agents-change-dialog', 'Change dialog, phone', 'Change what Codex may do')
export const AgentsDisconnectPhone = phone('pages-connected-agents--agents-disconnect-dialog', 'Disconnect dialog, phone', 'Disconnect Claude Code?')

const history = {
  list: async () => listed({ ...CLAUDE, endedAt: ago(HOUR) }),
  actions: async () => [
    { id: 'one', at: ago(2 * HOUR), label: 'Changed an issue', link: { path: '/issue/ADV-82', title: 'Check the launch date' }, canUndo: true, note: null },
    { id: 'two', at: ago(3 * HOUR), label: 'Created a document', canUndo: false, note: null },
  ],
}
const openActions = async (root: HTMLElement) => {
  const c = await opened(root)
  await userEvent.click(await c.findByRole('button', { name: /^Actions by Claude Code/ }))
  await expect(await c.findByRole('link', { name: 'Check the launch date' })).toHaveAttribute('href', '#/issue/ADV-82')
  return c
}
export const AgentsActions = shown('Actions after disconnect', history, async ({ canvasElement }) => {
  const c = await openActions(canvasElement)
  await expect(c.getByText('Created a document')).toBeVisible()
  await expect(c.getByRole('button', { name: 'Undo' })).toBeVisible()
})
export const AgentsActionsPhone = phone('pages-connected-agents--agents-actions', 'Actions, phone', 'Check the launch date')
const undone = fn<Calls['undo']>().mockResolvedValue({ message: 'Undone.' })
export const AgentsUndo = shown('Undo after disconnect', { ...history, undo: undone }, async ({ canvasElement }) => {
  const c = await openActions(canvasElement)
  await userEvent.click(c.getByRole('button', { name: 'Undo' }))
  await expect(undone).toHaveBeenCalledWith('claude', 'one')
})

const many = Array.from({length:100},(_,n)=>({id:String(n),at:ago(n*60000),label:'Changed an issue',link:{path:'/issue/'+n,title:LONG.repeat(2)+n},canUndo:true,note:null}))
export const AgentsHundred = shown('One hundred actions',{...of(agent('long',LONG)),actions:async()=>many},async ({canvasElement})=>{
  const c=await opened(canvasElement)
  const button=await c.findByRole('button',{name:/^Actions by/})
  button.focus()
  await userEvent.keyboard('{Enter}')
  await c.findByText(many[99]!.link.title)
  await expect(c.getAllByRole('button',{name:'Undo'})).toHaveLength(100)
})
export const AgentsHundredPhone = phone('pages-connected-agents--agents-hundred','One hundred on phone',many[99]!.link.title)
export const AgentsNames = shown('Distinct actions',{...history,actions:async()=>many.slice(0,2)},async ({canvasElement})=>{
  const c=await opened(canvasElement)
  await userEvent.click(await c.findByRole('button',{name:/^Actions by/}))
  await c.findByText(many[1]!.link.title)
  await expect(c.queryAllByRole('button',{name:'Undo'}).length).toBeLessThan(2)
})
export const AgentsEmpty = shown('Empty actions',{...history,actions:async()=>[]},async ({canvasElement})=>{
  const c=await opened(canvasElement)
  await userEvent.click(await c.findByRole('button',{name:/^Actions by/}))
  await expect(await c.findByText('No recent actions')).toBeVisible()
})
const message='Undone. Kept later changes to description.'
const feedback=(failed:boolean)=>shown(failed?'Failed undo':'Partial undo',{...history,undo:async()=>{
  await new Promise(r=>setTimeout(r,300))
  if(failed) throw new Error('Already undone.')
  return {message}
}},async ({canvasElement})=>{
  const c=await openActions(canvasElement)
  const button=c.getByRole('button',{name:'Undo'})
  await userEvent.click(button)
  await expect(button).toBeDisabled()
  await expect(await screen.findByText(failed?'Already undone.':message)).toBeVisible()
})
export const AgentsPartial=feedback(false)
export const AgentsUndoFailure=feedback(true)

export const AgentsOpenHistory=shown('Open history',{...history},async ({canvasElement})=>{
  const c=await openActions(canvasElement)
  agentCalls.actions=async()=>many.slice(0,1)
  await waitFor(()=>expect(c.queryByText(many[0]!.link.title)).toBeTruthy(),{timeout:3000})
})
