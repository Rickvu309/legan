import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentChat, AgentSession } from '../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { addServerDocuments } from '../workspace/documents/storySetups.ts'
import { icons } from '../../design-system/index.ts'

export default {
  title: 'Pages/Document marks',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const drawing = (el: Element | null) => el!.getElementsByTagName('svg')[0]!.innerHTML
const registered = (name: keyof typeof icons) => {
  const box = document.createElement('div')
  box.innerHTML = icons[name] ?? '<svg></svg>'
  return (box.firstChild as Element).innerHTML
}
const panel = async () => within(await screen.findByRole('complementary', { name: 'Agent' }))

const onDocument = (id: string) => () => {
  addServerDocuments()
  update({ agentPanel: { key: 'panel-mark-' + id, path: '/document/' + id, document: id } })
  return '/document/' + id
}

export const DocumentMarksPanelReport: Story = {
  ...page('/document/doc-run-1', { setup: onDocument('doc-run-1') }),
  name: 'Document marks, the agent panel names a report with the document mark',
  play: async () => {
    const root = await panel()
    const chip = (await root.findByText('Launch email plan', { selector: '.reslink *' })).closest('.reslink')
    await expect(drawing(chip)).toBe(registered('docRow'))
  },
}

const cited = () => {
  addServerDocuments()
  const run: AgentChat = {
    id: 'run-mark-cites', kind: 'chat', title: 'Launch files', prompt: 'Which files cover the launch?', issue: null, model: null as unknown as string, team: 'mkt',
    project: null, status: 'ready', startedAt: '9:40 AM', createdAt: '2026-12-18T09:40:00.000Z', updatedAt: '2026-12-18T09:41:00.000Z',
    sources: [], files: [], sessionOnly: true, messages: [
      { id: 'c1', role: 'user', text: 'Which files cover the launch?' },
      { id: 'c2', role: 'agent', text: 'Two files cover the launch.', steps: [], worked: 1, cites: [
        { kind: 'doc', id: 'doc-run-1', label: 'Launch email plan', to: '/document/doc-run-1' },
        { kind: 'doc', docKind: 'deck', id: 'deck-run-1', label: 'Launch review deck', to: '/document/deck-run-1' },
      ] },
    ],
  }
  update(s => ({ runs: [run, ...s.runs], agentPanel: { key: 'panel-mark-cites', path: '/projects', chatId: run.id } }))
  return '/projects'
}

export const DocumentMarksCites: Story = {
  ...page('/projects', { setup: cited }),
  name: 'Document marks, an answer cites a report and a deck by kind',
  play: async () => {
    const root = await panel()
    const cite = async (label: string) => (await root.findByText(label, { selector: '.as-cite, .as-cite *' })).closest('.as-cite')
    await expect(drawing(await cite('Launch email plan'))).toBe(registered('docRow'))
    await expect(drawing(await cite('Launch review deck'))).toBe(registered('deck'))
  },
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const thread = (me: string, id: string, title: string, document: string) => ({
  id, issue: null, document, documents: [document], project: null, title, creator: me, createdAt: ago(50), seenAt: ago(1),
  agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: id + '-r1', state: 'done', startedAt: ago(50), endedAt: ago(45), agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: id + '-ask', runId: id + '-r1', at: ago(50), type: 'prompt', body: 'Tighten it.' },
    { id: id + '-end', runId: id + '-r1', at: ago(45), type: 'response', body: 'Done.' },
  ],
} as AgentSession)
const REPORT_THREAD = 'Polish the email plan'
const DECK_THREAD = 'Polish the review deck'
const workThreads = () => {
  addServerDocuments()
  update(s => ({ agentSessions: [thread(s.session.me, 'ses-mark-report', REPORT_THREAD, 'doc-run-1'), thread(s.session.me, 'ses-mark-deck', DECK_THREAD, 'deck-run-1'), ...s.agentSessions] }))
  return '/workbench/ses-mark-report'
}
const rowOf = async (nav: ReturnType<typeof within>, title: string) => (await nav.findByRole('link', { name: new RegExp('^' + title) })).closest('.wsess-item')!

export const DocumentMarksWorkRows: Story = {
  ...page('/workbench', { setup: workThreads }),
  name: 'Document marks, Work rows and the thread head wear the document kind',
  play: async ({ canvasElement }) => {
    const nav = within(await within(canvasElement).findByRole('navigation', { name: 'Chats' }))
    const report = await rowOf(nav, REPORT_THREAD)
    const deck = await rowOf(nav, DECK_THREAD)
    await expect(drawing(report.querySelector('.wsess-item-kind'))).toBe(registered('docRow'))
    await expect(nav.getByRole('link', { name: new RegExp('^' + REPORT_THREAD + '.*Works on a document') })).toBeInTheDocument()
    await expect(drawing(deck.querySelector('.wsess-item-kind'))).toBe(registered('deck'))
    await waitFor(() => expect(canvasElement.querySelector('.as-sess-mark svg')).not.toBeNull())
    await expect(drawing(canvasElement.querySelector('.as-sess-mark'))).toBe(registered('docRow'))
    for (const [row, mark] of [[report, 'docRow'], [deck, 'deck']] satisfies [Element, keyof typeof icons][]) {
      await userEvent.pointer({ keys: '[MouseRight]', target: row.querySelector('a')! })
      const open = await within(await screen.findByRole('menu')).findByRole('menuitem', { name: /Open document/ })
      await expect(drawing(open)).toBe(registered(mark))
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    }
  },
}

export const DocumentMarksCitesGroup: Story = {
  ...page('/projects', { setup: () => {
    addServerDocuments()
    update({ agentPanel: { key: 'panel-mark-group', path: '/projects', sources: ['deck-run-1', 'doc-run-1'] } })
    return '/projects'
  } }),
  name: 'Document marks, a deck and a report are read under one heading',
  play: async () => {
    const root = await panel()
    await userEvent.type(root.getByRole('textbox'), 'Compare these two.{Enter}')
    const reply = await waitFor(() => {
      const said = getState().runs.find(r => r.kind === 'chat' && r.messages?.[0]?.text === 'Compare these two.')?.messages[1]
      expect(said).toBeTruthy()
      return said!
    }, { timeout: 15000 })
    const read = reply.steps!.filter(step => step.title === 'Read documents')
    await expect(read).toHaveLength(1)
    await expect(read[0]!.detail).toBe('Launch email plan, Launch review deck')
    await expect(reply.cites!.filter(c => c.kind === 'doc').map(c => c.id)).toEqual(['doc-run-1', 'deck-run-1'])
  },
}
