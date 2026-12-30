import { STATE_LABEL } from '../../lib/agent/agentSession.ts'
import { useEffect, useState, type ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { Computer, ComputerAgent, Hub } from '../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.tsx'
import { update } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { api } from '../../lib/remote/index.ts'

export default {
  title: 'Pages/Legan agent',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const seen = '2027-01-15T09:12:00.000Z'
const ready: ComputerAgent[] = [
  { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' },
  { id: 'codex', name: 'Codex', version: '0.177.3', model: null },
]
const STUDIO: Computer = { id: 'mach_studio', name: 'Studio Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: seen, agents: ready, runnerVersion: '0.2.0', updateAvailable: false }
const THINKPAD: Computer = { id: 'mach_thinkpad', name: 'ThinkPad', os: 'Ubuntu 24.04', status: 'offline', lastSeenAt: seen, agents: ready, runnerVersion: '0.2.0', updateAvailable: false }
const MISSING: Computer = { ...STUDIO, agents: [{ ...ready[0]!, problem: 'signed_out' }] }

const agentPage = (computers: Computer[], more: Partial<AppState> = {}) => page('/agent', { setup: () => update({ computers, ...more }) })

const pairingCode = async () => ({
  code: 'ABCD2345', expiresAt: new Date(Date.now() + 600_000).toISOString(),
  commands: { unix: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=ABCD2345 bash', windows: "$env:LEGAN_CODE='ABCD2345'; irm https://legan.app/install.ps1 | iex" },
})
function WithPairing({ Story }: { Story: ComponentType }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const machines = api().machines
    const before = machines.pairingCode
    machines.pairingCode = pairingCode
    setReady(true)
    return () => { machines.pairingCode = before }
  }, [])
  return ready && <Story />
}

const section = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('region', { name }))

export const AgentNoComputer: Story = {
  ...agentPage([]),
  name: 'Legan agent, no computer',
  decorators: [Story => <WithPairing Story={Story} />],
  play: async ({ canvasElement }) => {
    const computers = await section(canvasElement, 'Computers')
    await expect(computers.getByText('No computers yet')).toBeVisible()
    const agents = await section(canvasElement, 'Ready to work')
    await expect(agents.getAllByText('No computer')).toHaveLength(2)
    await expect(within(canvasElement).getByRole('button', { name: 'Open Work' })).toBeVisible()
    await userEvent.click(computers.getByRole('button', { name: 'Add computer' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add computer' })).toBeVisible())
  },
}

export const AgentOneOnline: Story = {
  ...agentPage([STUDIO]),
  name: 'Legan agent, one computer online, agents ready',
  play: async ({ canvasElement }) => {
    const computers = await section(canvasElement, 'Computers')
    await expect(computers.getByText('Studio Mac')).toBeVisible()
    await expect(computers.getByText('Online')).toBeVisible()
    const agents = await section(canvasElement, 'Ready to work')
    await expect(agents.getAllByText('Ready')).toHaveLength(2)
    await expect(agents.getAllByText('On Studio Mac')).toHaveLength(2)
    await expect(within(canvasElement).getByText('When you assign work, Legan reads the items you link.')).toBeVisible()
  },
}

export const AgentOneOffline: Story = {
  ...agentPage([THINKPAD]),
  name: 'Legan agent, one computer offline',
  play: async ({ canvasElement }) => {
    const computers = await section(canvasElement, 'Computers')
    await expect(computers.getByText('ThinkPad')).toBeVisible()
    await expect(computers.getByText('Offline')).toBeVisible()
  },
}

export const AgentMissing: Story = {
  ...agentPage([MISSING]),
  name: 'Legan agent, agents missing',
  play: async ({ canvasElement }) => {
    const agents = await section(canvasElement, 'Ready to work')
    await expect(agents.getByText('Not signed in')).toBeVisible()
    await expect(agents.getByText(/Claude Code is not signed in\. On that computer, run:/)).toBeVisible()
    await expect(agents.getByRole('button', { name: 'Copy claude' })).toBeVisible()
    await expect(agents.getByText('Not installed')).toBeVisible()
    await expect(agents.getByText('Codex is not installed.')).toBeVisible()
  },
}

const DESKTOP: Computer = { ...MISSING, id: 'mach_desk', name: 'Desktop' }
const HUB: Hub = { id: 'desk', machine: 'mach_desk', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'j1', machine: STUDIO.id, name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }] }

export const AgentThroughHub: Story = {
  ...agentPage([MISSING, DESKTOP], { hubs: [HUB], agentAccounts: [], aiSources: [] }),
  name: 'Legan agent, a hub works, so nobody is asked to sign in',
  play: async ({ canvasElement }) => {
    const agents = await section(canvasElement, 'Ready to work')
    await expect(agents.getByText('Each computer needs one of these, signed in or with a hub or an AI address.')).toBeVisible()
    await expect(agents.getByText('On Studio Mac')).toBeVisible()
    await expect(agents.queryByText(/is not signed in/)).toBeNull()
  },
}

export const AgentRecentEmpty: Story = {
  ...agentPage([STUDIO], { agentSessions: [], runs: [] }),
  name: 'Legan agent, no recent work',
  play: async ({ canvasElement }) => {
    const recent = await section(canvasElement, 'Recent work')
    await expect(recent.getByText('No recent work yet')).toBeVisible()
  },
}

export const AgentRecentWork: Story = {
  ...agentPage([STUDIO]),
  name: 'Legan agent, recent work',
  play: async ({ canvasElement }) => {
    const recent = await section(canvasElement, 'Recent work')
    const rows = recent.getAllByRole('link')
    await expect(rows.length).toBeGreaterThan(0)
    await expect(rows.length).toBeLessThanOrEqual(5)
    await expect(rows[0]!.getAttribute('href')).toMatch(/\/work\//)
    const words = [...Object.values(STATE_LABEL), 'Open']
    for (const row of rows) await expect(words.some(word => row.textContent.includes(word))).toBe(true)
  },
}
