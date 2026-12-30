import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import type { Computer } from '../../../../../shared/index.ts'
import { navigate } from '../../../lib/router.ts'
import { update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

export default {
  title: 'Pages/Home second computer',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const claude = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }
const STUDIO: Computer = { id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null, updateAvailable: false }
const OFFICE: Computer = { id: 'mach_office', name: 'Office desktop', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: '2027-01-15T09:00:00.000Z', agents: [claude], runnerVersion: '0.3.0', updateAvailable: false }

export const HomeStartSecondComputer: Story = {
  ...page('/workspace', { fresh: true, setup: () => update({ computers: [], agentAccounts: [], agentRuns: [], agentSessions: [], runs: [] }) }),
  name: 'Home, a second computer that connects first leaves the first one as the default',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const start = within(await c.findByRole('region', { name: 'Get started' }))
    await waitFor(() => expect(start.getByText(/LEGAN_CODE=EXAMPLE2/)).toBeVisible())
    update({ computers: [STUDIO] })
    await expect(await start.findByText('Studio Mac')).toBeVisible()
    await waitFor(() => expect(start.queryByText(/LEGAN_CODE=/)).toBeNull())
    update({ computers: [STUDIO, OFFICE] })
    await expect(await start.findByRole('heading', { name: 'Your computer' })).toBeVisible()
    await expect(await start.findByText('Office desktop')).toBeVisible()
    navigate('/router')
    const goes = await c.findByRole('region', { name: 'What goes where' })
    goes.scrollIntoView({ block: 'start' })
    await expect(await within(goes).findByRole('button', { name: 'Default computer: Studio Mac' })).toBeVisible()
  },
}
