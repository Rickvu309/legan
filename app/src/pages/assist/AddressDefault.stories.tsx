import { useEffect, useState, type ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, AiSource, Computer, SourceAnswer } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { scriptWillRun } from './workTarget.ts'

const meta = { title: 'Pages/Work at an address without a model', id: 'pages-address-default', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const SEEN = '2026-12-18T09:00:00.000Z'
const STUDIO: Computer = {
  id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: SEEN, runnerVersion: '0.2.42', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }],
}
const GATEWAY: AiSource = { id: 'asrc_gateway', machine: STUDIO.id, agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: null, source: 'asrc_gateway/1', state: 'ready' }
const ANSWER: SourceAnswer = {
  chosen: { agent: 'claude', source: GATEWAY.source, label: GATEWAY.name, model: null, machine: STUDIO.id, account: GATEWAY.id, reason: 'your_setting', because: 'your_default' }, waiting: null, refused: null,
}
const CHAT: AgentSession = {
  id: 'ses-address', issue: null, document: null, project: null, title: 'Count the cups', createdAt: SEEN, seenAt: SEEN, agent: 'claude', model: 'default', sessionId: null, plan: null,
  runs: [{ id: 'run-address', state: 'running', startedAt: SEEN, agent: 'claude' }],
  activities: [{ id: 'ask', runId: 'run-address', at: SEEN, type: 'prompt', body: 'Count the cups sold last week.' }],
}

function Answered({ Story }: { Story: ComponentType }) {
  const [ready] = useState(() => { scriptWillRun(async () => ANSWER); return true })
  useEffect(() => () => scriptWillRun(null), [])
  return ready && <Story />
}
const at = (path: string) => ({
  ...page(path, { setup: () => update(s => ({
    computers: [STUDIO], agentAccounts: [], aiSources: [GATEWAY], hubs: [], agentSessions: [CHAT],
    computer: { ...s.computer, agent: 'claude', machine: STUDIO.id, routes: { chat: { agent: 'claude', source: GATEWAY.source, model: null } } },
  })) }),
  decorators: (Story: ComponentType) => <Answered Story={Story} />,
})

export const BuildButton: Story = {
  ...at('/issue/ADV-1'),
  name: 'The build button names the default of Claude Code after it is picked',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /^Build model: / }))
    const menu = within(await screen.findByRole('menu', { name: 'Build model' }))
    await userEvent.click(await menu.findByRole('menuitemradio', { name: 'Claude Code default' }))
    await expect(await screen.findByRole('button', { name: 'Build model: Claude Code default' })).toHaveTextContent('Claude Code default')
  },
}

export const ChatDetails: Story = {
  ...at('/workbench/ses-address'),
  name: 'The details of a chat name the default of Claude Code until the model that answers is known',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Chat details' }))
    const row = (await canvas.findByText('Model:', { selector: '.proplist-sr' })).closest<HTMLElement>('.proplist-row')!
    await waitFor(() => expect(within(row).getByText('Claude Code default')).toBeVisible())
  },
}
