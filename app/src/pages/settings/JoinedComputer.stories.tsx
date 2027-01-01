import { useEffect, useState, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, waitFor, within } from 'storybook/test'
import type { AgentId, Computer } from '../../../../shared/index.ts'
import { api } from '../../lib/remote/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { openAddComputer } from './addComputer.tsx'

const meta = {
  title: 'Pages/Joined computer',
  id: 'pages-joined-computer',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const SEEN = '2027-01-15T09:12:00.000Z'
const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' } as const
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null } as const
const BEFORE: Computer = { id: 'mach_before', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: SEEN, pausedAt: SEEN, agents: [CLAUDE, CODEX], runnerVersion: '0.3.0', updateAvailable: false }
const AGAIN: Computer = { ...BEFORE, id: 'mach_again' }
const FIRST: Computer = { ...BEFORE, id: 'mach_first', pausedAt: null, agents: [CLAUDE] }
const ENOUGH = 'Claude Code is enough to start. You can add Codex later.'
const PAUSED = 'It’s paused, so nothing new starts there. Turn on Take new work on its page in Router.'

const pairingCode = async () => ({ code: 'ABCD2345', expiresAt: new Date(Date.now() + 600_000).toISOString(), commands: { unix: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=ABCD2345 bash', windows: "$env:LEGAN_CODE='ABCD2345'; irm https://legan.app/install.ps1 | iex" } })

function Opened({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const { machines } = api()
    const before = machines.pairingCode
    machines.pairingCode = pairingCode
    setReady(true)
    return () => { machines.pairingCode = before }
  }, [])
  useEffect(() => { if (ready) openAddComputer() }, [ready])
  return ready && children
}

const opened = (agent: AgentId, ...computers: Computer[]) => ({ ...page('/router', { setup: () => update(s => ({ computers, agentAccounts: [], computer: { ...s.computer, agent } })) }), decorators: [Story => <Opened><Story /></Opened>] }) satisfies Story

async function joins(computer: Computer) {
  const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
  await waitFor(() => expect(dialog.getByRole('button', { name: /^Copy command: / })).toBeVisible())
  update({ computers: [computer] })
  await waitFor(() => expect(dialog.getByText('Connected')).toBeVisible())
  return dialog
}

export const OneAgentIsEnough: Story = {
  ...opened('claude'),
  name: 'Add computer, one agent is ready and the other isn’t installed',
  play: async () => {
    const dialog = await joins(FIRST)
    await waitFor(() => expect(dialog.getByText('Not installed')).toBeVisible())
    await expect(dialog.getByRole('link', { name: 'Install Codex' })).toBeVisible()
    await expect(dialog.getByText(ENOUGH)).toBeVisible()
    await expect(dialog.queryByText(PAUSED)).toBeNull()
  },
}

export const ReadyButNotTheDefault: Story = {
  ...opened('codex'),
  name: 'Add computer, the agent that is ready isn’t the default, so nothing is said to be enough',
  play: async () => {
    const dialog = await joins(FIRST)
    await waitFor(() => expect(dialog.getByText('Not installed')).toBeVisible())
    await expect(dialog.getByRole('link', { name: 'Install Codex' })).toBeVisible()
    await expect(dialog.queryByText(/is enough to start/)).toBeNull()
  },
}

export const PausedComputerAgain: Story = {
  ...opened('claude', BEFORE),
  name: 'Add computer, a paused computer that is connected again says that it is paused',
  play: async () => {
    const dialog = await joins(AGAIN)
    await waitFor(() => expect(dialog.getByText(PAUSED)).toBeVisible())
    await expect(dialog.queryByText(ENOUGH)).toBeNull()
  },
}

export const PausedComputerAgainAt360: Story = {
  ...inFrame('pages-joined-computer--paused-computer-again', 360, 'A paused computer connected again on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-joined-computer--paused-computer-again', found => found.body.textContent!.includes(PAUSED))
    const list = doc.querySelector('.pc-agents')!
    await expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
  },
}
