import { useEffect, useState, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, waitFor, within } from 'storybook/test'
import type { Computer } from '../../../../shared/index.ts'
import { api } from '../../lib/remote/index.ts'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { openAddComputer } from './addComputer.tsx'

const meta = {
  title: 'Pages/Unheard computer',
  id: 'pages-unheard-computer',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ADDED: Computer = { id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null, updateAvailable: false }
const ANSWERED: Computer = { ...ADDED, status: 'online', lastSeenAt: '2027-01-15T09:12:00.000Z', runnerVersion: '0.3.0', agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }] }
const CHECKING = 'Checking Claude Code and Codex on that computer…'
const UNHEARD = /^No word from this computer yet\./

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

const lists = (...computers: Computer[]) => update({ computers })

async function aMinuteLater(look: () => Promise<void>) {
  const { now } = Date
  Date.now = () => now() + 61_000
  try {
    document.dispatchEvent(new Event('visibilitychange'))
    await look()
  } finally {
    Date.now = now
  }
}

async function added(computer: Computer) {
  const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
  await waitFor(() => expect(dialog.getByRole('button', { name: /^Copy command: / })).toBeVisible())
  lists(computer)
  await waitFor(() => expect(dialog.getByText('Connected')).toBeVisible())
  await waitFor(() => expect(dialog.getByText(CHECKING)).toBeVisible())
  await expect(dialog.queryByText(UNHEARD)).toBeNull()
  return dialog
}

const story = { ...page('/router', { setup: () => lists() }), decorators: [Story => <Opened><Story /></Opened>] } satisfies Story

export const UnheardComputer: Story = {
  ...story,
  name: 'Add computer, a minute without a word from it, then it answers',
  play: async () => {
    const dialog = await added(ADDED)
    await aMinuteLater(async () => {
      await waitFor(() => expect(dialog.getByText(UNHEARD)).toBeVisible())
      await expect(dialog.getByText(UNHEARD)).toHaveTextContent('In Terminal there, run:')
      await expect(dialog.getByRole('button', { name: 'Copy ~/.legan/bin/legan restart' })).toBeVisible()
      await expect(dialog.getByText('Offline')).toBeVisible()
      await expect(dialog.queryByText('Connected')).toBeNull()
      await expect(dialog.queryByText(CHECKING)).toBeNull()
      lists(ANSWERED)
      await waitFor(() => expect(dialog.getByText('Claude Code is ready.')).toBeVisible())
      await expect(dialog.getByText('Connected')).toBeVisible()
      await expect(dialog.queryByText(UNHEARD)).toBeNull()
    })
  },
}

export const UnheardWindowsComputer: Story = {
  ...story,
  name: 'Add computer, a minute without a word from a Windows computer',
  play: async () => {
    const dialog = await added({ ...ADDED, name: 'Office PC', os: 'Windows 11' })
    await aMinuteLater(async () => {
      await waitFor(() => expect(dialog.getByText(UNHEARD)).toHaveTextContent('In PowerShell there, run:'))
      await expect(dialog.getByRole('button', { name: 'Copy & "$env:USERPROFILE\\.legan\\bin\\legan.cmd" restart' })).toBeVisible()
    })
  },
}
