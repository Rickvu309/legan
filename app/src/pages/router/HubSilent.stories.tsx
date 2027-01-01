import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, Hub } from '../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-silent', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ago = (minutes: number) => new Date(Date.parse(STORY_NOW) - minutes * 60_000).toISOString()
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, problem: 'signed_out' }], repos: [], ...more,
})
const LAPTOP = computer('laptop', 'Laptop')
const DESKTOP = computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' })
const HUB: Hub = {
  id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }],
  callers: [{ join: 'join-laptop', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: ago(12) }],
}
const TITLE = 'The hub on Desktop doesn’t answer'
const HELP = 'Check that its computer is awake and the hub is on.'

const put = (status: Computer['status'], on = true) => update({ computers: [LAPTOP, { ...DESKTOP, status, lastSeenAt: ago(status === 'online' ? 0 : 6) }], hubs: [{ ...HUB, on }] })
const silent = () => page('/router', { setup: () => { update({ hubUses: [], agentAccounts: [], agentRuns: [] }); put('offline') }, now: atClock(STORY_NOW) })

export const Silent: Story = {
  ...silent(),
  name: 'A hub that doesn’t answer is named, and nobody is asked to sign in',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const heading = (name: string) => waitFor(() => expect(c.getByRole('heading', { level: 1, name })).toBeVisible())
    const ai = within(await c.findByRole('region', { name: 'My AI' }))
    await heading('Desktop is offline')
    await expect(await c.findByText(/^Legan hasn’t heard from Desktop/)).toBeVisible()
    await expect(ai.getByText(`${TITLE}. ${HELP}`)).toBeVisible()
    await expect(c.queryByRole('heading', { level: 1, name: /^Sign in/ })).toBeNull()
    await expect(ai.queryByText(/account login/)).toBeNull()
    await userEvent.click(ai.getByRole('button', { name: 'Sign-in commands' }))
    await expect(ai.getAllByText(/account login claude/)).toHaveLength(2)
    await userEvent.click(ai.getByRole('button', { name: 'Hide commands' }))
    put('online', false)
    await heading('The hub on Desktop is off')
    await expect(ai.getByText(`${TITLE}. ${HELP}`)).toBeVisible()
    put('online')
    await heading('Desktop')
    await expect(ai.getByText('Legan can still work through a hub or an AI address that is ready.')).toBeVisible()
    put('offline')
    await heading('Desktop is offline')
  },
}
export const SilentDark: Story = { ...silent(), globals: { theme: 'dark' } }
