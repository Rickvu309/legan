import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, AiSource, Computer } from '../../../../shared/index.ts'
import { ApiError, api } from '../../lib/remote/index.ts'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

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
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Add computer' }))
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
    const reason = await within(await openAdd(canvasElement)).findByText(/^Couldn’t get a command\./)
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
    await within(dialog).findByText('Waiting for your computer…')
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
