import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AiSource, Computer } from '../../../../shared/index.ts'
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

type Shown = { computers: Computer[]; accounts?: AgentAccount[]; addresses?: AiSource[]; pairingCode?: ReturnType<typeof api>['machines']['pairingCode'] }
const shows = ({ computers, accounts = [], addresses = [], pairingCode }: Shown) => page('/router', {
  setup: () => update(s => ({ computers, agentAccounts: accounts, aiSources: addresses, agentRuns: [], hubs: [], computer: { ...s.computer, machine: computers[0]!.id, routes: {} } })),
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
const canBeRead = (label: HTMLElement) => label.scrollWidth <= label.clientWidth || !!label.closest('[title]')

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
    await expect(canBeRead(chosen.querySelector<HTMLElement>('.sel-label')!), 'the chosen name is whole, or shows whole on hover').toBe(true)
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
      await expect(canBeRead(item.querySelector<HTMLElement>('.menu-item-label')!), `${name} is whole, or shows whole on hover`).toBe(true)
    }
  },
}

export const EqualNamesToldApart: Story = {
  ...shows({ computers: [{ ...FIRST, name: 'MacBook Pro' }, { ...SECOND, name: 'MacBook Pro' }] }),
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
    })
  },
}
