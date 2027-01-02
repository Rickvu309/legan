import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, useState } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AiSource, Computer, Hub, HubAccount, HubBecause, HubUse, MachineRepository, WorkOrder } from '../../../../../shared/index.ts'
import { Button, DesignSystemProvider, OverlayHost } from '../../../design-system/index.ts'
import { getState, reset, update, useStore } from '../../../lib/store.ts'
import { BuildWith, TargetNote } from './BuildWith.tsx'
import { standIn } from './standIn.ts'
import { useTarget } from './useTarget.ts'

const REPO = 'github.com/kestrel/client-portal'
const CLIENT: MachineRepository = { key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [] }

const computer = (id: string, name: string, changes: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-19T11:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false, repos: [CLIENT], proxy: null,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null, models: ['gpt-6.3-astra'] }], ...changes,
})
const account = (id: string, machine: string, changes: Partial<AgentAccount> = {}): AgentAccount => ({
  id, machine, agent: 'claude', method: 'claude.ai', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: '2026-12-01T00:00:00.000Z', checkedAt: null, expiresAt: null, ...changes,
})
const order = (target: WorkOrder['target'], repository: string | null = REPO): WorkOrder => ({
  id: 'order-1', key: 'WO-1', project: 'p1', title: 'Send the reminder email', body: [], outOfScope: '', criteria: [], ready: true, repository, target, pins: null, stage: 'ready', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null, createdAt: '2026-12-01T00:00:00.000Z',
})

const STUDIO = computer('studio', 'Studio Mac')
const WORKSTATION = computer('desk', 'Workstation', { os: 'Ubuntu 24.04', proxy: { address: '100.101.102.103:4460', name: null } })
const THINKPAD = computer('thinkpad', 'ThinkPad', { os: 'Windows 11' })
const HERE = account('a-studio', 'studio')
const THERE = account('a-desk', 'desk')
const CODEX = account('a-codex', 'desk', { agent: 'codex', method: 'chatgpt', plan: 'Plus', state: 'expired' })

const GATEWAY: AiSource = { id: 'asrc_gateway', machine: 'studio', agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_gateway/1', state: 'ready' }
const THROUGH = 'claude/hub/desk'
const HUB: Hub = { id: 'desk', machine: 'desk', on: true, address: '100.64.0.9:47820', version: null, accounts: [], callers: [{ join: 'join-studio', machine: 'studio', name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }] }
const KEY: HubAccount = { id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }
const PAID: Hub = { ...HUB, accounts: [KEY] }
const LOCAL: Hub = { ...HUB, accounts: [{ ...KEY, id: 'local', label: 'Small model', kind: 'local' }] }

type Scene = {
  computers: Computer[]
  accounts: AgentAccount[]
  addresses?: AiSource[]
  sharedAddress?: AiSource
  order: WorkOrder
  warning?: string
  fail?: boolean
  fixed?: boolean
  width?: number
  last?: WorkOrder['target']
  hub?: Hub
  use?: HubUse
  stoodIn?: HubBecause
}

const scene = { fail: false }

function Side({ fixed = false }: { fixed?: boolean }) {
  const orders = useStore(s => s.workOrders)
  const found = orders?.find(o => o.id === 'order-1')
  return found ? <OrderSide order={found} fixed={fixed} /> : null
}

const Rows = ({ order: shown, fixed }: { order: WorkOrder; fixed: boolean }) => <BuildWith target={useTarget(shown)} fixed={fixed} />

function OrderSide({ order: shown, fixed }: { order: WorkOrder; fixed: boolean }) {
  const target = useTarget(shown)
  return (
    <aside style={{ display: 'grid', gap: 12 }}>
      <Button kind="primary" disabled={!target.ready}>Build</Button>
      <TargetNote target={target} />
      <Rows order={shown} fixed={fixed} />
    </aside>
  )
}

function Stage({ scene: next }: { scene: Scene }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const before = standIn.answer
    standIn.answer = async repository => {
      if (scene.fail) throw new Error('offline')
      const answered = await before(repository)
      const shared = next.sharedAddress
      const present = shared ? {
        ...answered, sharedSources: [shared], accounts: { ...answered.accounts, [shared.id]: { block: null, warning: null } },
        computers: answered.computers.map(c => c.id === shared.machine ? { ...c, accounts: { ...c.accounts, [shared.id]: { block: null, warning: null } } } : c),
      } : answered
      const found = next.stoodIn ? { ...present, usual: { machine: 'studio', account: THROUGH, model: null, hubBecause: next.stoodIn } } : present
      return next.warning ? { ...found, computers: found.computers.map(c => ({ ...c, accounts: Object.fromEntries(Object.entries(c.accounts).map(([id, one]) => [id, { ...one, warning: next.warning ?? null }])) })) } : found
    }
    scene.fail = next.fail ?? false
    reset()
    update({ computers: next.computers, agentAccounts: next.accounts, aiSources: next.addresses ?? [], hubs: next.hub ? [next.hub] : [], hubUses: next.use ? [next.use] : [], workOrders: [next.order, ...(next.last ? [{ ...order(next.last), id: 'order-0', key: 'WO-0' }] : [])] })
    setReady(true)
    return () => { standIn.answer = before; reset() }
  }, [next])
  return ready && <div style={{ width: `min(${next.width ?? 276}px, 100%)`, padding: 12 }}><Side {...(next.fixed && { fixed: true })} /></div>
}

const framed: Decorator = Story => <DesignSystemProvider><OverlayHost><Story /></OverlayHost></DesignSystemProvider>

const meta = {
  title: 'Pages/Factory computer and account',
  id: 'factory-target',
  component: Stage,
  tags: ['!autodocs'],
  parameters: { layout: 'padded', controls: { disable: true }, actions: { disable: true } },
  decorators: [framed],
} satisfies Meta<typeof Stage>

export default meta

type Story = StoryObj<typeof meta>

const both = { computers: [STUDIO, WORKSTATION, THINKPAD], accounts: [HERE, THERE, CODEX] }
const chosen = { machine: 'studio', account: 'a-studio', model: null }

export const NothingChosen: Story = {
  name: 'Nothing chosen, then both picked',
  args: { scene: { ...both, order: order(null) } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Build needs a computer and an account.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Build' })).toBeDisabled()
    await expect(c.getByRole('button', { name: 'Choose account' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Choose computer' }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await waitFor(() => expect(menu.getByText('Can’t be used')).toBeVisible())
    await waitFor(() => expect(menu.getByText('Runs Windows, and builds need macOS or Linux.')).toBeVisible())
    await userEvent.click(menu.getByText('Studio Mac'))
    await expect(await c.findByText('Build needs an account.')).toBeVisible()
    await expect(getState().workOrders?.[0]?.target).toBeNull()
    await expect(c.queryByRole('button', { name: 'Choose computer' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Choose account' }))
    const accounts = within(await screen.findByRole('menu', { name: 'Account' }))
    await userEvent.click(accounts.getByText('On Workstation. The files go there over Tailscale.'))
    await expect(await c.findByText(/The prompt and a copy of the files go from Studio Mac to Workstation/)).toBeVisible()
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    await waitFor(() => expect(getState().workOrders?.[0]?.target).toEqual({ machine: 'studio', account: 'a-desk', model: null }), { timeout: 5000 })
  },
}

export const OnlyOne: Story = {
  name: 'The only computer and account are chosen already',
  args: { scene: { computers: [STUDIO], accounts: [HERE], order: order(null) } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    await expect(c.getByText('Studio Mac')).toBeVisible()
    await expect(c.getByText('Claude Code Max')).toBeVisible()
    await expect(c.queryByText(/^Build needs/)).toBeNull()
  },
}

export const LastChoice: Story = {
  name: 'The last choice for the repository is back',
  args: { scene: { ...both, order: order(null), last: { machine: 'desk', account: 'a-studio', model: null } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('Workstation')).toBeVisible())
    await expect(c.getByText('Claude Code Max on Studio Mac')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /Computer/ }))
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Computer' })).getByText('Studio Mac'))
    await waitFor(() => expect(getState().workOrders?.[0]?.target).toEqual({ machine: 'studio', account: 'a-studio', model: null }), { timeout: 5000 })
  },
}

export const GoesOffline: Story = {
  name: 'The chosen computer goes offline while the page is open',
  args: { scene: { ...both, order: order(chosen) } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    update({ computers: [{ ...STUDIO, status: 'offline' }, WORKSTATION, THINKPAD] })
    await expect(await c.findByText(/Studio Mac has been offline since/)).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent(/Studio Mac has been offline since/)
    await expect(c.getByText('Legan won’t switch to another computer or account by itself.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Build' })).toBeDisabled()
    await expect(getState().workOrders?.[0]?.target).toEqual(chosen)
  },
}

export const Unchecked: Story = {
  name: 'Legan can’t be asked, then it can',
  args: { scene: { ...both, order: order(chosen), fail: true } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Legan couldn’t check your computers.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Build' })).toBeDisabled()
    scene.fail = false
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
  },
}

export const BlockedAccount: Story = {
  name: 'The account’s sign-in expired',
  args: { scene: { ...both, order: order({ machine: 'desk', account: 'a-codex', model: 'gpt-6.3-astra' }) } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('The Codex sign-in on Workstation has expired.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Copy ~/.legan/bin/legan account login codex' })).toBeVisible()
  },
}

export const GrokBuildCantBuild: Story = {
  name: 'A Grok Build account can’t build work orders yet, and the page says which agents can',
  args: { scene: { computers: [computer('box', 'Build box', { os: 'Ubuntu 24.04', agents: [...STUDIO.agents, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] })], accounts: [account('a-claude', 'box'), account('a-grok', 'box', { agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account' })], order: order({ machine: 'box', account: 'a-grok', model: null }) } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Grok Build can’t build work orders yet. Choose Claude Code or Codex.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Build' })).toBeDisabled()
    await expect(c.getByRole('button', { name: 'Choose account' })).toBeVisible()
  },
}

export const GrokBuildInTheAccountMenu: Story = {
  name: 'The account menu says that Grok Build can’t build work orders yet, and Claude Code can be chosen',
  args: { scene: { computers: [computer('box', 'Build box', { os: 'Ubuntu 24.04', agents: [...STUDIO.agents, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] })], accounts: [account('a-claude', 'box', { label: 'Claude Code account' }), account('a-grok', 'box', { agent: 'grok', method: 'grok.com', plan: null, label: 'Grok Build account' })], order: order({ machine: 'box', account: 'a-claude', model: null }) } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const build = await c.findByRole('button', { name: 'Build' })
    await waitFor(() => expect(build).toBeEnabled())
    const openMenu = async () => {
      await userEvent.click(c.getByRole('button', { name: /^Account/ }))
      return screen.findByRole('menu', { name: 'Account' })
    }
    await userEvent.click(within(await openMenu()).getByRole('menuitemradio', { name: /^Claude Code Max/ }))
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Account' })).toBeNull())
    await waitFor(() => expect(build).toBeEnabled())
    const menu = await openMenu()
    const claude = within(menu).getByRole('menuitemradio', { name: /^Claude Code Max/ })
    const grok = within(menu).getByRole('menuitemradio', { name: /^Grok Build/ })
    await expect(claude).toBeChecked()
    await waitFor(() => expect(within(claude).getByText('On Build box')).toBeVisible())
    await expect(menu).not.toHaveTextContent(/grok\.com/i)
    await waitFor(() => {
      const [row, shown] = [grok.getBoundingClientRect(), menu.getBoundingClientRect()]
      return expect(row.top >= shown.top && row.bottom <= Math.min(shown.bottom, window.innerHeight), 'the row is read without scrolling').toBe(true)
    })
    await waitFor(() => expect(within(grok).getByText('Can’t build work orders yet.')).toBeVisible())
    await expect(grok).not.toBeChecked()
  },
}

export const CommandOfTwoLines: Story = {
  ...BlockedAccount,
  name: 'A command of two lines keeps clear of the edge of its box',
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('button', { name: 'Copy ~/.legan/bin/legan account login codex' })
    const text = document.createRange()
    text.selectNodeContents(box.querySelector('code')!)
    await expect(text.getClientRects(), 'the command takes two lines here').toHaveLength(2)
    const [outer, inner] = [box.getBoundingClientRect(), text.getBoundingClientRect()]
    await expect(Math.min(inner.top - outer.top, outer.bottom - inner.bottom)).toBeGreaterThanOrEqual(4)
  },
}

export const EditsOnly: Story = {
  name: 'A computer that can’t run checks',
  args: { scene: { ...both, computers: [{ ...STUDIO, commands: false }, WORKSTATION], order: order(chosen), warning: 'Studio Mac can’t run commands, so the agent only edits files and your checks will show as not run.' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    await expect(c.getByRole('button', { name: 'How to fix' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /Computer/ }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await waitFor(() => expect(menu.getByText('Can’t run your checks there. It can still edit files.')).toBeVisible())
  },
}

export const Removed: Story = {
  name: 'The chosen computer was removed',
  args: { scene: { ...both, order: order({ machine: 'gone', account: 'a-studio', model: null }) } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('The computer you chose was removed from Legan.')).toBeVisible()
    await expect(c.getByText('Removed computer')).toBeVisible()
  },
}

export const NoComputers: Story = { name: 'No computer yet', args: { scene: { computers: [], accounts: [], order: order(null) } } }

const LENT = 'With the account on Workstation, Claude Code can edit files but can’t run commands. Legan still runs your checks on Studio Mac.'

export const Running: Story = {
  name: 'Fixed while an attempt runs',
  args: { scene: {
    ...both, computers: [{ ...STUDIO, commands: true, repos: [{ ...CLIENT, checks: [{ name: 'Links', command: 'npm run links' }] }] }, WORKSTATION],
    order: order({ machine: 'studio', account: 'a-desk', model: 'sonnet' }), fixed: true, warning: LENT,
  } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Claude Code Max on Workstation')).toBeVisible()
    await waitFor(() => expect(c.getByRole('status')).toHaveTextContent(LENT))
    await expect(c.queryByRole('button', { name: /Computer/ })).toBeNull()
  },
}

export const ThroughAHub: Story = {
  name: 'A hub is chosen like an account',
  args: { scene: { ...both, order: order(chosen), hub: HUB } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    await expect(c.getByText('Claude Code Max')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /Account/ }))
    const menu = within(await screen.findByRole('menu', { name: 'Account' }))
    await userEvent.click(menu.getByText('Claude Code, through the hub on Workstation'))
    await waitFor(() => expect(getState().workOrders?.[0]?.target).toEqual({ machine: 'studio', account: THROUGH, model: null }), { timeout: 5000 })
    await expect(await c.findByText('Hub on Workstation')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Account: Claude Code, Hub on Workstation' })).toBeVisible()
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
  },
}

const USE: HubUse = { id: 'studio', machine: 'studio', mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }
const OF_MIRA = { machine: 'studio', account: 'claude/hub/guest_1', model: null }

export const ThroughAnotherPersonsHub: Story = {
  name: 'Another person’s hub is chosen only after a yes',
  args: { scene: { ...both, order: order(chosen), use: USE } },
  beforeEach: () => { localStorage.removeItem('legan.hubs.agreed') },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    const choose = async () => {
      await userEvent.click(c.getByRole('button', { name: /Account/ }))
      await userEvent.click(within(await screen.findByRole('menu', { name: 'Account' })).getByText('Claude Code, through Mira’s hub'))
      return within(await screen.findByRole('dialog', { name: 'Use Mira’s hub?' }))
    }
    await userEvent.click((await choose()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(getState().workOrders?.[0]?.target).toEqual(chosen)
    await userEvent.click((await choose()).getByRole('button', { name: 'Use this hub' }))
    await waitFor(() => expect(getState().workOrders?.[0]?.target).toEqual(OF_MIRA), { timeout: 5000 })
    await expect(await c.findByText('Mira’s hub')).toBeVisible()
    await expect(await c.findByText('Mira’s hub uses an API key, so its owner pays for your use.')).toBeVisible()
  },
}

export const AnotherPersonsHubRefused: Story = {
  name: 'A work order set to another person’s hub shows the usual account when that hub no longer lets the computer in',
  args: { scene: { computers: [STUDIO], accounts: [HERE], order: order(OF_MIRA), use: { ...USE, state: 'refused' } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Claude Code Max')).toBeVisible()
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    await expect(getState().workOrders?.[0]?.target).toEqual(OF_MIRA)
  },
}

export const AnotherPersonsHubLimited: Story = {
  name: 'A work order keeps another person’s hub while the limit there is reached, and says until when',
  args: { scene: { computers: [STUDIO], accounts: [HERE], order: order(OF_MIRA), use: { ...USE, limited: { until: '2999-01-01T12:00:00+07:00' } } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Mira’s hub')).toBeVisible()
    await expect(await c.findByText(/^Your limit on Mira’s hub is reached until .+\./)).toBeVisible()
    await expect(getState().workOrders?.[0]?.target).toEqual(OF_MIRA)
  },
}

const PRICE = 'The hub on Workstation uses an API key, so your provider charges per use.'

export const HubCharged: Story = {
  name: 'A hub that the person chose says what it costs, in the list and beside Build',
  args: { scene: { ...both, order: order(chosen), hub: PAID } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    await expect(c.queryByText(PRICE)).toBeNull()
    await userEvent.click(c.getByRole('button', { name: /Account/ }))
    const menu = within(await screen.findByRole('menu', { name: 'Account' }))
    await waitFor(() => expect(menu.getByText('On Studio Mac. Charged per use')).toBeVisible())
    await userEvent.click(menu.getByText('Claude Code, through the hub on Workstation'))
    await waitFor(() => expect(c.getByText(PRICE)).toBeVisible())
    await expect(c.getByRole('button', { name: 'Build' })).toBeEnabled()
  },
}

export const AccountCharged: Story = {
  name: 'An account that the last build used and that costs money is named with its cost beside Build',
  args: { scene: { computers: [STUDIO], accounts: [account('a-studio', 'studio', { method: 'api_key', plan: null, label: 'API key' })], order: order(null), last: chosen } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('Claude Code, API key costs money for each use.')).toBeVisible())
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
  },
}

const SIGNED_OUT_THERE = 'None of your computers has a connected Claude Code account, so this runs through the hub on Workstation.'

export const HubStandsIn: Story = {
  name: 'A hub that Legan chose says why and what it costs, beside Build',
  args: { scene: { computers: [STUDIO, WORKSTATION], accounts: [], order: order(null), hub: PAID, stoodIn: 'no_sign_in' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText(`${SIGNED_OUT_THERE} It uses an API key, so your provider charges per use.`)).toBeVisible())
    await expect(c.getByText('Hub on Workstation')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Build' })).toBeEnabled()
  },
}

export const HubStandsInLocal: Story = {
  name: 'A hub with a local model says why Legan chose it, and no price',
  args: { scene: { computers: [STUDIO, WORKSTATION], accounts: [], order: order(null), hub: LOCAL, stoodIn: 'no_sign_in' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText(SIGNED_OUT_THERE)).toBeVisible())
    await expect(c.queryByText(/charges per use|local model/)).toBeNull()
  },
}

export const HubOff: Story = {
  name: 'The chosen hub is off',
  args: { scene: { ...both, order: order({ ...chosen, account: THROUGH }), hub: { ...HUB, on: false } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('The hub on Workstation doesn’t answer.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Copy ~/.legan/bin/legan hub on' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Build' })).toBeDisabled()
    const account = c.getByRole('button', { name: /Account/ })
    await userEvent.hover(account)
    await screen.findByRole('tooltip', {}, { timeout: 3000 })
    await expect(screen.getByRole('tooltip')).toHaveTextContent('Hub on Workstation')
    await userEvent.unhover(account)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    for (let i = 0; i < 9 && document.activeElement !== account; i++) await userEvent.tab()
    await expect(account).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Hub on Workstation'))
  },
}

const LONG = 'Máy trạm phòng kế toán của Nguyễn Thị Hồng Hạnh tại Thành phố Hồ Chí Minh ' + 'x'.repeat(60)
export const Worst: Story = {
  name: 'Forty computers with long names, on a phone',
  args: {
    scene: {
      computers: Array.from({ length: 40 }, (_, i) => computer('m' + i, `${LONG} ${i + 1}`, { repos: i < 5 ? [CLIENT] : [] })), accounts: Array.from({ length: 40 }, (_, i) => account('a' + i, 'm' + i)),
      order: order({ machine: 'm3', account: 'a7', model: null }), width: 296,
    },
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /Computer/ }))
    await userEvent.type(await screen.findByPlaceholderText('Find computer…'), 'Minh')
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth)
  },
}

const SIGNED_OUT = account('a-studio', 'studio', { state: 'signed_out' })

export const AddressBuilds: Story = {
  args: { scene: { computers: [STUDIO], accounts: [SIGNED_OUT], addresses: [GATEWAY], order: order({ machine: 'studio', account: 'a-studio', model: 'opus' }) } },
  name: 'An address with a key can build on a computer that is signed out',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('button', { name: 'Build' })).toBeDisabled()
    await userEvent.click(await c.findByRole('button', { name: /^Account/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Claude Code, Team gateway.*May be charged per use/ }))
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    await expect(getState().workOrders![0]!.target).toEqual({ machine: 'studio', account: 'asrc_gateway', model: null })
    await expect(c.getByText('Claude Code, Team gateway')).toBeVisible()
    await expect(c.getByText('big-model')).toBeVisible()
  },
}

export const AddressRemoved: Story = {
  args: { scene: { computers: [STUDIO], accounts: [HERE], sharedAddress: { ...GATEWAY, name: 'API key', host: '' }, order: order({ machine: 'studio', account: 'asrc_gateway', model: null }) } },
  name: 'A member can build with an address on a shared computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Build' })).toBeEnabled())
    await expect(c.getByText('Claude Code, API key')).toBeVisible()
  },
}

export const ChosenAddressRemoved: Story = {
  args: { scene: { computers: [STUDIO], accounts: [HERE], order: order({ machine: 'studio', account: 'asrc_gateway', model: null }) } },
  name: 'An address that was removed says so and asks for another account',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('The AI address you chose is no longer on your computers.')).toBeVisible()
    await expect(c.getByText('Removed address')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Build' })).toBeDisabled()
    await expect(c.getByRole('button', { name: 'Choose account' })).toBeVisible()
  },
}

const TEAM_DESK = { id: 'team-desk', name: 'Team desk', status: 'online', agents: [{ id: 'claude', name: 'Claude Code', models: null }], commands: true, repos: [CLIENT], audience: { kind: 'team', teamName: 'Advisory' } } as unknown as Computer

export const SharedComputer: Story = {
  name: 'A shared computer beside your own, with the AI it has',
  args: { scene: { computers: [STUDIO, TEAM_DESK], accounts: [HERE], sharedAddress: { ...GATEWAY, id: 'asrc_desk', machine: 'team-desk', name: 'API key', host: '', source: 'asrc_desk/1' }, order: order(null), width: 360 } },
  play: async ({ canvasElement }) => {
    const c = within(await within(canvasElement).findByRole('region', { name: 'Build with' }))
    await userEvent.click(await c.findByRole('button', { name: /^(Choose computer|Computer:)/ }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await waitFor(() => expect(menu.getByText('Shared. API key.')).toBeVisible())
    await waitFor(() => expect(menu.getByText('Studio Mac')).toBeVisible())
  },
}

const LONG_DESK = 'Máy trạm của Phòng Thiết kế và Truyền thông Nguyễn Thị Phương Thảo'

export const SharedUnavailable: Story = {
  args: { scene: { computers: [STUDIO, { ...TEAM_DESK, name: LONG_DESK, pausedAt: '2027-01-01T08:00:00.000Z' }, { ...TEAM_DESK, id: 'garage', name: 'G', status: 'offline' }], accounts: [HERE], order: order(null) } },
  play: async ({ canvasElement }) => {
    const c = within(await within(canvasElement).findByRole('region', { name: 'Build with' }))
    await userEvent.click(await c.findByRole('button', { name: /^(Choose computer|Computer:)/ }))
    const menu = within(await screen.findByRole('menu', { name: 'Computer' }))
    await expect(await menu.findByText('Shared. Paused, so it takes no new work.')).toBeVisible()
    await waitFor(() => expect(menu.getByText('Shared. Offline.')).toBeVisible())
    await waitFor(() => expect(menu.getByText(LONG_DESK)).toBeVisible())
  },
}
