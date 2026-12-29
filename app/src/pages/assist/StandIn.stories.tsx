import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentId, AgentRun, AgentSession, Computer, SourceAnswer, WorkRunWith } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { addCongVan } from '../workspace/documents/storySetups.ts'
import { scriptRuns } from './replies.ts'
import { scriptWillRun } from './workTarget.ts'

const meta = { title: 'Pages/Agent that stands in', id: 'pages-stand-in', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const AT = '2026-12-18T09:20:00.000Z'
const ISSUE = '/issue/ADV-1'
const DOCUMENT = 'cong-van-gia-han'
const STANDS_IN = 'Codex isn’t ready on “Linux desktop”, so this goes to Claude Code.'
const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null } as const
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null } as const
const computer = (id: string, name: string, agents: Computer['agents']): Computer => ({ id, name, os: 'Ubuntu 24.04', status: 'online', lastSeenAt: AT, runnerVersion: '0.3.0', updateAvailable: false, agents })
const LINUX = computer('mach_linux', 'Linux desktop', [CLAUDE, { ...CODEX, problem: 'signed_out' }])
const OFFICE = computer('mach_office', 'Office desktop', [CLAUDE, CODEX])

let asked = 0

const onLinux = (usual: AgentId, runWith: WorkRunWith) => update(s => ({
  computers: [LINUX, OFFICE], computer: { ...s.computer, machine: OFFICE.id, agent: usual, models: {}, routes: {} },
  agentAccounts: [], aiSources: [], hubs: [], hubUses: [], workView: { ...s.workView, runWith },
}))

const goes: SourceAnswer = { chosen: { agent: 'claude', source: null, label: null, model: null, machine: LINUX.id, account: null, reason: 'picked', because: 'picked' }, waiting: null, refused: null }
const refused: SourceAnswer = { chosen: null, waiting: null, refused: { reason: 'machine_unknown', text: 'That computer can’t use this account. Choose another computer, then send it again.', machine: null, account: null } }

const answers = (answer: SourceAnswer, hosted = true) => () => {
  asked = 0
  const pending = () => new Promise<never>(() => {})
  if (hosted) scriptRuns({ start: pending, stop: pending, answer: pending, rerun: pending })
  scriptWillRun(async () => { asked++; return answer })
  return () => { scriptRuns(null); scriptWillRun(null) }
}

const panel = async () => within(await screen.findByRole('complementary', { name: 'Agent' }))

const twoFrames = () => new Promise(resolve => { requestAnimationFrame(() => requestAnimationFrame(resolve)) })

const inPanel = (hosted: boolean) => page(ISSUE, {
  setup: () => {
    onLinux('codex', { machine: LINUX.id, model: null })
    update({ agentPanel: { key: 'stand-in', path: ISSUE } })
    return ISSUE
  },
  beforeEach: answers(goes, hosted),
})

export const PickedAgentIsNamed: Story = {
  ...page('/workbench', { setup: () => onLinux('claude', { agent: 'codex', model: null, machine: LINUX.id, pickedAgent: true }), beforeEach: answers(refused) }),
  name: 'A picked agent is named in the reason',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Codex isn’t ready on “Linux desktop”.', { ignore: '.sr-only' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Choose another agent' })).toBeVisible()
    await expect(canvas.queryByText(/so this goes to/)).toBeNull()
  },
}

export const PanelSaysWhichAgent: Story = {
  ...inPanel(true),
  name: 'The side panel says which agent stands in',
  play: async () => {
    await expect(await (await panel()).findByText(STANDS_IN)).toBeVisible()
  },
}

export const PanelOfLocalApp: Story = {
  ...inPanel(false),
  name: 'Nothing in the side panel of the local app',
  play: async () => {
    const root = await panel()
    await expect(await root.findByRole('textbox')).toBeVisible()
    await waitFor(() => expect(asked).toBeGreaterThan(0))
    await twoFrames()
    await expect(root.queryByText(STANDS_IN)).toBeNull()
  },
}

export const PanelOnWorkingDocument: Story = {
  ...page('/documents', {
    setup: () => {
      addCongVan()
      onLinux('codex', { machine: LINUX.id, model: null })
      update(s => ({
        agentSessions: [{
          id: 'ses-works', issue: null, document: DOCUMENT, documents: [DOCUMENT], project: null, title: 'Fill the letter', creator: s.session.me,
          createdAt: AT, seenAt: AT, agent: 'claude', sessionId: 'ses-works', plan: null, folder: 'work-works',
          runs: [{ id: 'run-works', state: 'running', startedAt: AT, agent: 'claude', model: 'sonnet' }], activities: [{ id: 'run-works-ask', runId: 'run-works', at: AT, type: 'prompt', body: 'Fill the letter.' }],
        } as AgentSession, ...s.agentSessions],
        agentRuns: [{ id: 'run-works', session: 'ses-works', state: 'running', agent: 'claude', document: DOCUMENT } as AgentRun, ...(s.agentRuns ?? [])],
      }))
      return '/document/' + DOCUMENT
    },
    beforeEach: answers(goes),
  }),
  name: 'No agent is named for a document Legan is still working on, until the document is removed',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Edit anyway' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Edit anyway' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    await userEvent.click(await (await panel()).findByRole('button', { name: /, chat history$/ }))
    const newChat = await screen.findByRole('menuitem', { name: /New chat/ })
    const before = asked
    await userEvent.click(newChat)
    await waitFor(async () => expect((await panel()).getByRole('group', { name: 'Context' })).toBeVisible())
    await waitFor(() => expect(asked).toBeGreaterThan(before))
    await twoFrames()
    await expect((await panel()).queryByText(STANDS_IN)).toBeNull()
    await userEvent.click(within((await panel()).getByRole('group', { name: 'Context' })).getByRole('button', { name: /^Remove/ }))
    await expect(await (await panel()).findByText(STANDS_IN)).toBeVisible()
  },
}
