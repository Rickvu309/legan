import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AppState } from '../../lib/store.ts'
import type { Computer } from '../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
import { demoComputer } from '../../lib/agent/computer.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { expectNoEntranceOnLoad, watchEntrances } from '../../design-system/testing/motion.ts'
import { scriptRuns } from './replies.ts'
import { scriptWillRun } from './workTarget.ts'
import { addCongVan, addDeck, addServerDocuments } from '../workspace/documents/storySetups.ts'

export default {
  title: 'Pages/Agent panel',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Panel = NonNullable<AppState['agentPanel']>
type Chat = AppState['runs'][number]
type Message = Chat['messages'][number]
type Session = AppState['agentSessions'][number]
type RunState = Session['runs'][number]['state']

const ISSUE = 'ADV-1'
const PATH = '/issue/' + ISSUE
const LONG_TITLE = 'Count the cups sold at the riverside kiosk'
const HEADER = ['Title', 'Chat options', 'Open in Work', 'Close agent']

const panel = () => screen.findByRole('complementary', { name: 'Agent' })
const headerParts = (root: Element) => [...root.querySelectorAll('.ap-head :is(button, a[href], h2)')]
const headerNames = (root: Element) => headerParts(root).map(el => el.classList.contains('ap-current') ? 'Title' : el.getAttribute('aria-label'))

async function expectHeader(root: Element) {
  await waitFor(() => expect(headerNames(root)).toEqual(HEADER))
  await waitFor(() => { for (const part of headerParts(root)) expect(part).toBeVisible() })
}

const chatRun = (id: string, title: string, messages: Message[]) => ({
  id, kind: 'chat', title, prompt: messages[0]?.text ?? '', issue: ISSUE, model: null, team: getState().issues.find(i => i.id === ISSUE)?.team ?? null,
  project: null, status: 'ready', startedAt: '9:40 AM', createdAt: '2026-12-18T09:40:00.000Z', updatedAt: '2026-12-18T09:41:00.000Z',
  messages, sources: [], files: [], sessionOnly: true,
}) as unknown as Chat

const withChat = (title: string, messages: Message[]) => () => {
  const run = chatRun('run-panel-story', title, messages)
  update(s => ({ runs: [run, ...s.runs], agentPanel: { key: 'panel-story', path: PATH, issue: ISSUE, chatId: run.id } as Panel }))
  return PATH
}

const earlier = () => chatRun('run-panel-earlier', 'Supplier prices for March', [{ id: 'e1', role: 'user', text: 'What did the suppliers charge in March?' }, { id: 'e2', role: 'agent', text: 'Beans went up 4%.', cites: [], steps: [], worked: 1 }])

const openWith = (path: string, chat: Partial<Panel> & { chatId?: string }, extra: Partial<AppState> = {}) => () => {
  update(s => ({ ...extra, agentPanel: { key: 'panel-story-' + path, path, ...chat } }))
  return path
}

const answered: Message[] = [
  { id: 'm1', role: 'user', text: 'How many cups did the kiosk sell last week?' },
  { id: 'm2', role: 'agent', text: 'The kiosk sold **1,284 cups** last week, 9% more than the week before.', cites: [], steps: [], worked: 2 },
]

const openPanel = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
  return panel()
}

export const AgentPanelEmpty: Story = {
  ...page(PATH, { setup: () => { update(s => ({ runs: [earlier(), ...s.runs] })); return openWith(PATH, { issue: ISSUE })() } }),
  name: 'Agent panel, empty',
  play: async () => {
    const root = await panel()
    await expectHeader(root)
    expect(within(root).getByRole('button', { name: 'New chat, chat history' })).toHaveAttribute('aria-haspopup', 'menu')
  },
}

export const AgentPanelEmptyDark: Story = { ...AgentPanelEmpty, name: 'Agent panel, empty, dark', globals: { theme: 'dark' } }

export const AgentPanelFirstEver: Story = {
  ...page(PATH, { setup: () => openWith(PATH, { issue: ISSUE }, { runs: [], agentSessions: [] })() }),
  name: 'Agent panel, first chat ever, title is plain text',
  play: async () => {
    const root = await panel()
    await expectHeader(root)
    expect(within(root).queryByRole('button', { name: /chat history/ })).toBeNull()
    expect(within(root).getByRole('heading', { name: 'New chat' })).toBeVisible()
  },
}

export const AgentPanelFirstEverDark: Story = { ...AgentPanelFirstEver, name: 'Agent panel, first chat ever, dark', globals: { theme: 'dark' } }

export const AgentPanelHeaderKeepsItsControls: Story = {
  ...page(PATH),
  name: 'Agent panel header keeps its controls from empty to answered',
  play: async () => {
    const root = await openPanel()
    await expectHeader(root)
    const box = within(root).getByRole('textbox')
    await userEvent.type(box, 'How many cups did we sell?')
    await expectHeader(root)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(within(root.querySelector<HTMLElement>('.ap-body')!).getByText('How many cups did we sell?')).toBeInTheDocument())
    expect(box).toHaveValue('')
    await expectHeader(root)
    await waitFor(() => expect(root.querySelector('.ap-head .ap-title')!.textContent).not.toBe('New chat'))
    await waitFor(() => expect(getState().runs.find(r => r.kind === 'chat' && r.issue === ISSUE)?.messages.some(m => m.role === 'agent')).toBe(true), { timeout: 8000 })
    await expectHeader(root)
  },
}

export const AgentPanelOpenedChatHoldsStill: Story = {
  ...page(PATH, { setup: withChat('Cups at the kiosk', answered) }),
  name: 'Agent panel opened on a chat moves none of its messages',
  play: async () => {
    const root = await panel()
    await waitFor(() => expect(root.querySelectorAll('.as-msg')).toHaveLength(2))
    await expectNoEntranceOnLoad(root.querySelector('.as-thread')!)
  },
}

export const AgentPanelFirstMessageSlidesIn: Story = {
  ...page(PATH),
  name: 'Agent panel slides in the first message and its answer once',
  play: async () => {
    const root = await openPanel()
    const watch = watchEntrances(root)
    await userEvent.type(within(root).getByRole('textbox'), 'How many cups did we sell?{Enter}')
    await waitFor(() => expect(root.querySelector('.as-msg.agent:not(.live)')).not.toBeNull(), { timeout: 8000 })
    await new Promise(ok => setTimeout(ok, 250))
    watch.stop()
    expect(watch.entered.filter(el => el.matches('.as-msg'))).toEqual([...root.querySelectorAll('.as-msg')])
  },
}

export const AgentPanelEnterSends: Story = {
  ...page(PATH),
  name: 'Agent panel sends on Enter and makes a line on Shift+Enter',
  play: async () => {
    const root = await openPanel()
    const box = within(root).getByRole('textbox')
    await userEvent.type(box, 'First line{Shift>}{Enter}{/Shift}second line')
    expect(box).toHaveValue('First line\nsecond line')
    expect(getState().runs.some(r => r.kind === 'chat' && r.issue === ISSUE)).toBe(false)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getState().runs.find(r => r.kind === 'chat' && r.issue === ISSUE)?.messages[0]?.text).toBe('First line\nsecond line'))
  },
}

export const AgentPanelEscapeCloses: Story = {
  ...page(PATH),
  name: 'Agent panel closes on Escape and gives focus back to the Agent button',
  play: async () => {
    const trigger = await screen.findByRole('button', { name: 'Agent' })
    await userEvent.click(trigger)
    const root = await panel()
    await waitFor(() => expect(root.contains(document.activeElement)).toBe(true))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Agent' }))
    expect(screen.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-expanded', 'false')
  },
}

export const AgentPanelCloseButton: Story = {
  ...page(PATH),
  name: 'Agent panel close button is always there and closes it',
  play: async () => {
    const root = await openPanel()
    const close = within(root).getByRole('button', { name: 'Close agent' })
    await waitFor(() => expect(close).toBeVisible())
    await userEvent.click(close)
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Agent' }))
  },
}

export const AgentPanelAnswered: Story = {
  ...page(PATH, { setup: withChat('Cups sold last week', answered) }),
  name: 'Agent panel, answered',
  play: async () => {
    const root = await panel()
    await expectHeader(root)
    expect(within(root).getByRole('button', { name: 'Cups sold last week, chat history' })).toBeVisible()
  },
}

export const AgentPanelAnsweredDark: Story = { ...AgentPanelAnswered, name: 'Agent panel, answered, dark', globals: { theme: 'dark' } }

export const AgentPanelLongTitle: Story = {
  ...page(PATH, { setup: withChat(LONG_TITLE, answered) }),
  name: 'Agent panel shows a 40-character title whole',
  play: async () => {
    expect(LONG_TITLE).toHaveLength(42)
    const root = await panel()
    await expectHeader(root)
    const title = root.querySelector('.ap-head .ap-title')!
    expect(title).toHaveTextContent(LONG_TITLE)
    if (root.getBoundingClientRect().width >= 386) await waitFor(() => expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth))
    const controls = [...root.querySelectorAll('.ap-head .icon-btn')]
    const rect = root.getBoundingClientRect()
    for (const c of controls) expect(c.getBoundingClientRect().right).toBeLessThanOrEqual(rect.right)
  },
}

export const AgentPanelLongTitleDark: Story = { ...AgentPanelLongTitle, name: 'Agent panel shows a 40-character title whole, dark', globals: { theme: 'dark' } }

export const AgentPanelVeryLongTitle: Story = {
  ...page(PATH, { setup: withChat('Count the cups sold at the riverside kiosk and the station kiosk, every day of the week, with the supplier prices', answered) }),
  name: 'Agent panel cuts a very long title and keeps its controls',
  play: async () => {
    const root = await panel()
    await expectHeader(root)
    const title = root.querySelector('.ap-head .ap-title')!
    await waitFor(() => expect(title.scrollWidth).toBeGreaterThan(title.clientWidth))
  },
}

export const AgentPanelOpenInWork: Story = {
  ...page(PATH, { setup: withChat('Cups sold last week', answered) }),
  name: 'Agent panel opens the chat in Work',
  play: async () => {
    const root = await panel()
    const link = within(root).getByRole('link', { name: 'Open in Work' })
    expect(link.getAttribute('href')).toContain('/workbench/run-panel-story')
    await userEvent.click(link)
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    await waitFor(() => expect(location.hash + location.pathname).toContain('/workbench/run-panel-story'))
  },
}

const PANEL_QUESTION = 'Count the takeaway cups too, or only the cups served at the tables?'

const withSession = (state: RunState) => () => {
  update(s => ({
    agentSessions: [{
      id: 'ses-panel-story', issue: ISSUE, document: null, documents: [], project: null, title: '', creator: s.session.me,
      createdAt: '2026-12-18T09:40:00.000Z', seenAt: '2026-12-18T09:41:00.000Z', agent: 'claude', sessionId: 'ses-panel-story', plan: null, folder: 'work-panel-story',
      runs: [{ id: 'run-panel-1', state, startedAt: '2026-12-18T09:40:00.000Z', ...(state !== 'running' && { endedAt: '2026-12-18T09:41:00.000Z' }), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: 'run-panel-1-ask', runId: 'run-panel-1', at: '2026-12-18T09:40:00.000Z', type: 'prompt', body: 'Count the cups sold at the riverside kiosk last week.' },
        ...(state === 'done' ? [{ id: 'run-panel-1-end', runId: 'run-panel-1', at: '2026-12-18T09:41:00.000Z', type: 'response' as const, body: 'The kiosk sold **1,284 cups** last week.' }] : []),
        ...(state === 'waiting_input' ? [{ id: 'run-panel-1-end', runId: 'run-panel-1', at: '2026-12-18T09:41:00.000Z', type: 'elicitation' as const, body: PANEL_QUESTION }] : []),
      ],
    } satisfies Session, ...s.agentSessions],
  }))
  return PATH
}

const END = '2026-12-18T09:41:00.000Z'
const seenAt = () => getState().agentSessions.find(x => x.id === 'ses-panel-story')?.seenAt
const unseen = () => update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === 'ses-panel-story' ? { ...x, issue: null, seenAt: x.createdAt } : x)) }))

export const AgentPanelSeesTheAnswer: Story = {
  ...page(PATH, { setup: () => { withSession('done')(); unseen(); return openWith(PATH, { issue: null, session: 'ses-panel-story' })() } }),
  name: 'Agent panel, an answer on screen is seen, and an undo stays undone',
  play: async () => {
    await within(await panel()).findByText('1,284 cups')
    await waitFor(() => expect(seenAt()).toBe(END))
    unseen()
    await new Promise(resolve => setTimeout(resolve, 100))
    await expect(seenAt()).not.toBe(END)
  },
}

export const AgentPanelRunningSession: Story = {
  ...page(PATH, { setup: () => { withSession('running')(); return openWith(PATH, { issue: ISSUE, session: 'ses-panel-story' })() } }),
  name: 'Agent panel, running session',
  play: async () => {
    const root = await panel()
    await expectHeader(root)
    expect(within(root).getByRole('button', { name: 'Stop responding' })).toBeInTheDocument()
  },
}

export const AgentPanelRunningSessionDark: Story = { ...AgentPanelRunningSession, name: 'Agent panel, running session, dark', globals: { theme: 'dark' } }

export const AgentPanelDoneSession: Story = {
  ...page(PATH, { setup: withSession('done') }),
  name: 'Agent panel, finished session',
  play: async () => {
    const root = await openPanel()
    await expectHeader(root)
    await userEvent.click(within(root).getByRole('button', { name: 'Chat options' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('complementary', { name: 'Agent' })).toBeInTheDocument()
  },
}

export const AgentPanelCardAfterRestore: Story = {
  ...page(PATH, {
    setup: () => {
      addServerDocuments()
      withSession('done')()
      const me = getState().session.me
      const base = { document: 'doc-run-1', kind: 'document', applied: true, title: 'Land rights memo', bytes: 1200, at: '2026-12-18T09:41:00.000Z' }
      update(s => ({
        agentSessions: s.agentSessions.map(x => x.id === 'ses-panel-story' ? { ...x, document: 'doc-run-1', documents: ['doc-run-1'] } : x),
        documentVersions: [
          { ...base, id: 'ver_panel_1', n: 1, rev: 1, by: me, reason: 'edit', run: null, restoredFrom: null },
          { ...base, id: 'ver_panel_2', n: 2, rev: 2, by: 'legan', reason: 'agent', run: 'run-panel-1', restoredFrom: null },
          { ...base, id: 'ver_panel_3', n: 3, rev: 3, by: me, reason: 'restore', run: null, restoredFrom: 1 },
        ] as AppState['documentVersions'],
      }))
      return openWith(PATH, { issue: ISSUE, session: 'ses-panel-story' })()
    },
  }),
  name: 'Agent panel, result card after a restore',
  play: async () => {
    const root = await panel()
    const card = await within(root).findByRole('article', { name: /^Land rights memo.*Replaced.*You restored version 1/ })
    await expect(card).not.toHaveTextContent(/Updated/)
  },
}

export const AgentPanelQuestionReply: Story = {
  ...page(PATH, { setup: () => { withSession('waiting_input')(); return openWith(PATH, { issue: ISSUE, session: 'ses-panel-story' })() } }),
  name: 'Agent panel, question card Reply',
  play: async () => {
    const root = await panel()
    const card = (await within(root).findByText(PANEL_QUESTION)).closest<HTMLElement>('.callout')!
    await userEvent.click(within(card).getByRole('button', { name: 'Reply to this question' }))
    await waitFor(() => expect(root.querySelector('.ap-foot textarea')).toHaveFocus())
    await waitFor(() => expect(within(within(root).getByRole('group', { name: 'Asking about' })).getByText(/^Count the takeaway cups/)).toBeVisible())
  },
}

export const AgentPanelQuestionReplyDark: Story = { ...AgentPanelQuestionReply, name: 'Agent panel, question card Reply, dark', globals: { theme: 'dark' }, play: async () => { await panel() } }

export const AgentPanelDraftOptions: Story = {
  ...page(PATH),
  name: 'Agent panel options before the first message',
  play: async () => {
    const root = await openPanel()
    await userEvent.click(within(root).getByRole('button', { name: 'Chat options' }))
    const menu = within(await screen.findByRole('menu'))
    expect(menu.getByRole('menuitem', { name: 'Rename…' })).toBeInTheDocument()
    expect(menu.getByRole('menuitem', { name: 'Clear draft' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(menu.getByRole('menuitem', { name: 'Rename…' }))
    const field = await screen.findByRole('textbox', { name: 'Chat name' })
    await userEvent.clear(field)
    await userEvent.paste('Kiosk '.repeat(100))
    await expect(await screen.findByRole('alert')).toHaveTextContent('This name is too long to save. The most is 500 characters.')
    await userEvent.keyboard('{Enter}')
    await expect(field, 'the dialog stays open with the typed name').toHaveValue('Kiosk '.repeat(100))
    await userEvent.clear(field)
    await userEvent.type(field, 'Kiosk numbers{Enter}')
    await waitFor(() => expect(root.querySelector('.ap-head .ap-title')).toHaveTextContent('Kiosk numbers'))
  },
}

async function expectSuggestions(labels: string[]) {
  const root = await panel()
  const group = await within(root).findByRole('group', { name: 'Suggestions' })
  const buttons = within(group).getAllByRole('button')
  expect(buttons.map(b => b.innerText.trim())).toEqual(labels)
  return { root, buttons }
}

export const AgentPanelIssueSuggestions: Story = {
  ...page(PATH),
  name: 'Agent panel suggestions fill the box and do not send',
  play: async () => {
    await openPanel()
    const { root, buttons } = await expectSuggestions(['Summarize this issue', 'Draft a plan as a document', 'What’s missing to start?'])
    const runs = getState().runs.length
    await userEvent.click(buttons[0]!)
    const box = within(root).getByRole<HTMLTextAreaElement>('textbox')
    expect(box).toHaveValue('Summarize this issue in a few lines.')
    expect(document.activeElement).toBe(box)
    expect(box.selectionStart).toBe(box.value.length)
    expect(getState().runs.length).toBe(runs)
    expect(within(root).getByRole('group', { name: 'Suggestions' })).toBeInTheDocument()
    await userEvent.click(within(root).getByRole('button', { name: 'What’s missing to start?' }))
    expect(document.activeElement).toBe(box)
    expect(box).toHaveValue('What is missing before work on this issue can start?')
    expect(getState().runs.length).toBe(runs)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(within(root).queryByRole('group', { name: 'Suggestions' })).toBeNull())
  },
}

export const AgentPanelIssueSuggestionsDark: Story = { ...AgentPanelIssueSuggestions, name: 'Agent panel suggestions, dark', globals: { theme: 'dark' }, play: async () => { await openPanel() } }

export const AgentPanelDocumentSuggestions: Story = {
  ...page('/document/brand-voice', { setup: openWith('/document/brand-voice', { document: 'brand-voice', sources: [], team: 'mkt' }) }),
  name: 'Agent panel suggestions on a document',
  play: async () => {
    await expectSuggestions(['Make it shorter', 'Check it for mistakes', 'Add a summary at the top'])
  },
}

export const AgentPanelProjectSuggestions: Story = {
  ...page('/project/q1-launch', { setup: openWith('/project/q1-launch', { project: 'q1-launch', team: 'mkt' }) }),
  name: 'Agent panel suggestions on a project',
  play: async () => {
    await expectSuggestions(['Where does this project stand?', 'Draft an update to post', 'List the open risks'])
  },
}

export const AgentPanelTeamNoSuggestions: Story = {
  ...page('/team/mkt', { setup: openWith('/team/mkt', { team: 'mkt' }) }),
  name: 'Agent panel has no suggestions where nothing is on screen',
  play: async () => {
    const root = await panel()
    await expectHeader(root)
    expect(within(root).queryByRole('group', { name: 'Suggestions' })).toBeNull()
    expect(within(root).getByText('Ask about anything in this workspace.')).toBeInTheDocument()
  },
}

const contextChip = (root: HTMLElement) => within(root).findByRole('group', { name: 'Context' })

export const AgentPanelContextChip: Story = {
  ...page(PATH, { setup: openWith(PATH, { issue: ISSUE }) }),
  name: 'Agent panel names the issue on screen as the first chip',
  play: async () => {
    const root = await panel()
    const issue = getState().issues.find(i => i.id === ISSUE)
    const chips = await contextChip(root)
    expect(chips).toHaveTextContent(ISSUE + ' ' + issue!.title)
    const first = root.querySelector('.ap-foot .reslink')
    expect(chips.contains(first)).toBe(true)
  },
}

export const AgentPanelContextChipDark: Story = { ...AgentPanelContextChip, name: 'Agent panel context chip, dark', globals: { theme: 'dark' } }

export const AgentPanelDocumentChipOnce: Story = {
  ...page('/document/brand-voice', { setup: openWith('/document/brand-voice', { document: 'brand-voice', sources: [], team: 'mkt' }) }),
  name: 'Agent panel names the document on screen once',
  play: async () => {
    const root = await panel()
    const chips = await contextChip(root)
    expect(chips).toHaveTextContent('House style guide')
    expect(within(root).getAllByText('House style guide')).toHaveLength(1)
  },
}

export const AgentPanelRemoveContext: Story = {
  ...page(PATH),
  name: 'Agent panel without the issue chip starts a general chat',
  play: async () => {
    const root = await openPanel()
    const chips = await contextChip(root)
    await userEvent.click(within(chips).getByRole('button', { name: /^Remove/ }))
    await waitFor(() => expect(within(root).queryByRole('group', { name: 'Context' })).toBeNull())
    expect(within(root).queryByRole('group', { name: 'Suggestions' })).toBeNull()
    expect(within(root).getByText('Ask about anything in this workspace.')).toBeInTheDocument()
    const box = within(root).getByRole('textbox')
    await waitFor(() => expect(box).toHaveFocus())
    await userEvent.type(box, 'What is due this week?{Enter}')
    await waitFor(() => expect(getState().runs.find(r => r.kind === 'chat' && r.messages?.[0]?.text === 'What is due this week?')).toMatchObject({ issue: null }))
  },
}

export const AgentPanelLongContext: Story = {
  ...page(PATH, { setup: () => { update(s => ({ issues: s.issues.map(i => i.id === ISSUE ? { ...i, title: 'Rà soát hợp đồng thuê văn phòng Lá Cọ Tower và đề xuất mức trần điều chỉnh giá thuê hằng năm cho hội đồng quản trị' } : i) })); return openWith(PATH, { issue: ISSUE })() } }),
  name: 'Agent panel cuts a long non-Latin item name in its chip',
  play: async () => {
    const root = await panel()
    const chips = await contextChip(root)
    const chip = chips.querySelector('.reslink')
    expect(chip!.getBoundingClientRect().right).toBeLessThanOrEqual(root.getBoundingClientRect().right)
  },
}

const day = (offset: number, hour: number) => {
  const d = new Date()
  d.setDate(d.getDate() - offset)
  d.setHours(hour, 0, 0, 0)
  return d.toISOString()
}

const pastSession = (id: string, title: string, at: string, fields: Partial<Session> = {}): Session => ({
  id, issue: null, document: null, documents: [], project: null, title, creator: getState().session.me, createdAt: at, seenAt: at, agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: id + '-r', state: 'done', startedAt: at, endedAt: at, agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: id + '-ask', runId: id + '-r', at, type: 'prompt', body: title },
    { id: id + '-end', runId: id + '-r', at, type: 'response', body: 'Done.' },
  ],
  ...fields,
})

const withHistory = () => {
  update(s => ({
    agentSessions: [
      pastSession('ses-hist-today', 'Check the supplier invoices', day(0, 9), { seenAt: day(1, 9) }),
      pastSession('ses-hist-yesterday', 'Plan the riverside opening', day(1, 10)),
      pastSession('ses-hist-issue', 'Shorten the alert email', day(3, 10), { issue: ISSUE }),
      pastSession('ses-hist-issue-older', 'Collect the alert texts', day(5, 10), { issue: ISSUE }),
    ],
    runs: s.runs.filter(r => r.kind !== 'chat'),
  }))
  return openWith(PATH, { issue: ISSUE })()
}

export const AgentPanelHistory: Story = {
  ...page(PATH, { now: atClock(STORY_NOW), setup: withHistory }),
  name: 'Agent panel history lists only work about this issue',
  play: async () => {
    const root = await panel()
    await userEvent.click(within(root).getByRole('button', { name: 'New chat, chat history' }))
    const menu = await screen.findByRole('menu', { name: 'Chat history' })
    const items = within(menu).getAllByRole('menuitem').map(i => i.querySelector('.menu-item-label')!.textContent)
    expect(items).toEqual(['New chat', 'Shorten the alert email', 'Collect the alert texts'])
    expect([...menu.querySelectorAll('.menu-label')].map(l => l.textContent)).toEqual(['About ' + ISSUE])
    await userEvent.click(within(menu).getByRole('menuitem', { name: /Collect the alert texts/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Collect the alert texts, chat history' })).toBeInTheDocument())
    expect(await within(await panel()).findByRole('textbox', { name: /Reply to Legan/ })).toBeInTheDocument()
  },
}

export const AgentPanelHistoryDark: Story = { ...AgentPanelHistory, name: 'Agent panel history, dark', globals: { theme: 'dark' } }

export const AgentPanelHistorySearch: Story = {
  ...page(PATH, { now: atClock(STORY_NOW), setup: () => {
    const runs = Array.from({ length: 13 }, (_, i) => {
      const title = i === 12 ? 'Báo cáo kho' : 'Bao cao ' + (i + 1)
      const at = day(i, 9)
      return { ...chatRun('history-' + i, title, answered), createdAt: at, updatedAt: at }
    })
    return openWith(PATH, { issue: ISSUE }, { runs, agentSessions: [] })()
  } }),
  name: 'Find a chat reaches the oldest title and Enter respects typed accents',
  play: async () => {
    const root = await panel()
    await userEvent.click(within(root).getByRole('button', { name: 'New chat, chat history' }))
    const menu = within(await screen.findByRole('menu', { name: 'Chat history' }))
    const field = screen.getByRole('textbox', { name: 'Find a chat…' })
    expect(menu.queryByRole('menuitem', { name: /Báo cáo kho/ })).toBeNull()
    await userEvent.type(field, 'kho')
    await waitFor(() => expect(menu.getByRole('menuitem', { name: /Báo cáo kho/ })).toBeVisible())
    await userEvent.clear(field)
    expect(menu.queryByRole('menuitem', { name: /Báo cáo kho/ })).toBeNull()
    await userEvent.type(field, 'báo{Enter}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Báo cáo kho, chat history' })).toBeVisible())
  },
}

export const AgentPanelHistoryFound: Story = {
  ...AgentPanelHistorySearch,
  name: 'Find a chat with typed accents, open',
  play: async () => {
    const root = await panel()
    await userEvent.click(within(root).getByRole('button', { name: 'New chat, chat history' }))
    const menu = within(await screen.findByRole('menu', { name: 'Chat history' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Find a chat…' }), 'báo')
    await waitFor(() => expect(menu.getAllByRole('menuitem')[0]).toHaveTextContent('Báo cáo kho'))
  },
}

const until = async <T,>(find: () => T | null | undefined): Promise<T | null> => {
  for (let i = 0; i < 400; i++) {
    const found = find()
    if (found) return found
    await new Promise(ok => setTimeout(ok, 25))
  }
  return null
}

function OpenHistory() {
  useEffect(() => {
    void until(() => document.querySelector<HTMLElement>('#legan-agent .ap-current[aria-haspopup="menu"]')).then(button => button?.click())
  }, [])
  return null
}

const historyPage = page(PATH, { now: atClock(STORY_NOW), setup: withHistory })

export const AgentPanelHistoryOpen: Story = {
  render: () => <>{historyPage.render()}<OpenHistory /></>,
  beforeEach: historyPage.beforeEach,
  name: 'Agent panel history menu, open',
  play: async () => {
    const menu = await screen.findByRole('menu', { name: 'Chat history' })
    expect([...menu.querySelectorAll('.menu-label')].map(l => l.textContent)).toEqual(['About ' + ISSUE])
    const box = (await panel()).getBoundingClientRect()
    const shown = menu.closest('.popover')!.getBoundingClientRect()
    expect(shown.left).toBeGreaterThanOrEqual(box.left)
    expect(shown.right).toBeLessThanOrEqual(box.right)
  },
}

export const AgentPanelHistoryOpenDark: Story = { ...AgentPanelHistoryOpen, name: 'Agent panel history menu, open, dark', globals: { theme: 'dark' } }

const opensEmpty = async (labels: string[]) => {
  const runs = getState().runs.length
  const root = await openPanel()
  const box = within(root).getByRole('textbox')
  await waitFor(() => expect(box).toHaveFocus())
  expect(box).toHaveValue('')
  expect(root.querySelector('.ap-head .ap-title')).toHaveTextContent('New chat')
  if (labels.length) await expectSuggestions(labels)
  else expect(within(root).queryByRole('group', { name: 'Suggestions' })).toBeNull()
  expect(getState().runs.length).toBe(runs)
  return root
}

export const AgentOpensEmptyOnDocument: Story = {
  ...page('/document/brand-voice'),
  name: 'Agent opens an empty box on a written document',
  play: async () => {
    await opensEmpty(['Make it shorter', 'Check it for mistakes', 'Add a summary at the top'])
  },
}

export const AgentOpensEmptyOnProject: Story = {
  ...page('/project/q1-launch'),
  name: 'Agent opens an empty box on a project',
  play: async () => {
    await opensEmpty(['Where does this project stand?', 'Draft an update to post', 'List the open risks'])
  },
}

export const AgentOpensEmptyOnTeam: Story = {
  ...page('/team/mkt'),
  name: 'Agent opens an empty box on a team home',
  play: async () => {
    await opensEmpty([])
  },
}

export const AgentOpensEmptyOnDeck: Story = {
  ...page('/documents', { setup: () => { addServerDocuments(); return '/document/deck-run-1' } }),
  name: 'Agent on a deck is the one Agent button and opens the panel',
  play: async () => {
    expect(screen.queryByRole('button', { name: 'Ask Legan' })).toBeNull()
    await opensEmpty(['Make every title an action title', 'Add missing source footnotes', 'One message per slide'])
    expect(screen.queryByRole('dialog')).toBeNull()
  },
}

export const AgentOnDocumentOfWorkItem: Story = {
  ...page('/document/brand-voice', { setup: () => { update(s => ({ documents: s.documents.map(d => d.id === 'brand-voice' ? { ...d, issue: ISSUE } : d) })); return '/document/brand-voice' } }),
  name: 'Agent on a document that belongs to a work item links the work to that item',
  play: async () => {
    const issues = getState().issues.length
    await opensEmpty(['Make it shorter', 'Check it for mistakes', 'Add a summary at the top'])
    expect(getState().agentPanel).toMatchObject({ document: 'brand-voice', issue: ISSUE })
    expect(getState().issues.length).toBe(issues)
  },
}

const reportSession = () => update(s => ({
  agentSessions: [{
    id: 'ses-report', issue: null, document: 'brand-voice', documents: ['brand-voice'], project: null, title: 'Brand voice report', creator: s.session.me,
    createdAt: '2026-12-18T09:40:00.000Z', seenAt: '2026-12-18T09:41:00.000Z', agent: 'claude', sessionId: 'ses-report', plan: null, folder: 'work-report',
    runs: [{ id: 'run-report-1', state: 'done', startedAt: '2026-12-18T09:40:00.000Z', endedAt: '2026-12-18T09:41:00.000Z', agent: 'claude', model: 'sonnet' }],
    activities: [
      { id: 'run-report-1-ask', runId: 'run-report-1', at: '2026-12-18T09:40:00.000Z', type: 'prompt', body: 'Write our brand voice guide.' },
      { id: 'run-report-1-end', runId: 'run-report-1', at: '2026-12-18T09:41:00.000Z', type: 'response', body: 'The guide is ready in **House style guide**.' },
    ],
  }, ...s.agentSessions],
}))

export const AgentOnDocumentOpensItsConversation: Story = {
  ...page('/document/brand-voice', { setup: () => { reportSession(); return '/document/brand-voice' } }),
  name: 'Agent on a document a conversation made opens that conversation, and a reply stays in it',
  play: async () => {
    const sessions = getState().agentSessions.length
    const chats = getState().runs.filter(r => r.kind === 'chat').length
    const root = await openPanel()
    await waitFor(() => expect(within(root).getByRole('button', { name: 'Brand voice report, chat history' })).toBeInTheDocument())
    expect(within(root).queryByRole('group', { name: 'Suggestions' })).toBeNull()
    const box = within(root).getByRole('textbox')
    expect(box).toHaveAttribute('placeholder', 'Reply to Legan…')
    await userEvent.type(box, 'Add one line about tone in emails{Enter}')
    await waitFor(() => expect(getState().agentSessions.find(s => s.id === 'ses-report')!.activities.some(a => a.type === 'prompt' && a.body!.includes('tone in emails'))).toBe(true))
    expect(getState().agentSessions.length).toBe(sessions)
    expect(getState().runs.filter(r => r.kind === 'chat').length).toBe(chats)
    await waitFor(() => expect(getState().agentSessions.find(s => s.id === 'ses-report')!.runs.at(-1)!.state).toBe('done'), { timeout: 15000 })
  },
}

const HELD_AT = '2026-12-18T09:40:00.000Z'

const holdingRun = (documentId: string, title: string) => update(s => ({
  agentSessions: [{
    id: 'ses-hold', issue: null, document: null, documents: [], project: null, title, creator: s.session.me,
    createdAt: HELD_AT, seenAt: HELD_AT, agent: 'claude', sessionId: 'ses-hold', plan: null, folder: 'work-hold',
    runs: [{ id: 'run-hold-1', state: 'running', startedAt: HELD_AT, agent: 'claude', model: 'sonnet' }],
    activities: [{ id: 'run-hold-1-ask', runId: 'run-hold-1', at: HELD_AT, type: 'prompt', body: title + '.' }],
  }, ...s.agentSessions],
  agentRuns: [{ id: 'run-hold-1', session: 'ses-hold', state: 'running', agent: 'claude', document: documentId } as NonNullable<AppState['agentRuns']>[number], ...(s.agentRuns ?? [])],
}))

export const AgentOnDocumentSaysWhy: Story = {
  ...page('/documents', {
    setup: () => {
      addCongVan()
      holdingRun('cong-van-gia-han', 'Fill the letter')
      update(s => ({
        computers: [{ id: 'm-desk', name: 'Studio Mac', os: 'macOS 16.2', status: 'online' } as NonNullable<AppState['computers']>[number]],
        agentRuns: s.agentRuns!.map(run => run.id === 'run-hold-1' ? { ...run, machine: 'm-desk', choice: { kind: 'document' as const, source: 'claude/mark/one', label: 't•••@k•••.com', reason: 'your_setting' as const, computer: 'your_default' as const } } : run),
      }))
      return '/document/cong-van-gia-han'
    },
  }),
  name: 'A run on a document says which account and computer it uses, and why once it has ended',
  play: async () => {
    const root = await openPanel()
    await waitFor(() => expect(within(root).getByText('Claude Code, t•••@k•••.com on Studio Mac.')).toBeVisible())
    const endedAt = '2026-12-18T09:41:00.000Z'
    update(s => ({
      agentSessions: s.agentSessions.map(session => session.id === 'ses-hold' ? {
        ...session,
        runs: session.runs.map(run => ({ ...run, state: 'done' as const, endedAt })),
        activities: [...session.activities, { id: 'run-hold-1-end', runId: 'run-hold-1', at: endedAt, type: 'response' as const, body: 'The letter is filled in.' }],
      } : session),
      agentRuns: s.agentRuns!.map(run => run.id === 'run-hold-1' ? { ...run, state: 'done' as const, endedAt } : run),
    }))
    await waitFor(() => expect(within(root).getByText('Claude Code, t•••@k•••.com on Studio Mac. You set this account for documents and decks. The computer was your default.')).toBeVisible())
  },
}

async function editAnyway() {
  await userEvent.click(await screen.findByRole('button', { name: 'Edit anyway' }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: 'Edit while Legan is working?' })).getByRole('button', { name: 'Edit anyway' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit anyway' })).toBeNull())
}

async function askWhileHeld(title: string) {
  await editAnyway()
  const sessions = getState().agentSessions.length
  const chats = getState().runs.filter(r => r.kind === 'chat').length
  const root = await openPanel()
  await waitFor(() => expect(within(root).getByRole('button', { name: title + ', chat history' })).toBeInTheDocument())
  const box = within(root).getByRole('textbox')
  expect(box).toHaveAttribute('placeholder', 'Reply to Legan…')
  await userEvent.type(box, 'Also fix the dates{Enter}')
  await waitFor(() => expect(within(root).getByText('Legan is still working.')).toBeVisible())
  expect(getState().agentSessions.length).toBe(sessions)
  expect(getState().agentSessions.find(x => x.id === 'ses-hold')!.runs).toHaveLength(1)
  expect(getState().runs.filter(r => r.kind === 'chat').length).toBe(chats)
}

export const AgentOnHeldDeck: Story = {
  ...page('/documents', { setup: () => { addDeck(); holdingRun('market-entry-deck', 'Tighten the deck'); return '/document/market-entry-deck' } }),
  name: 'Agent on a deck a run holds, after Edit anyway, opens that run and starts no other',
  play: () => askWhileHeld('Tighten the deck'),
}

export const AgentOnHeldTemplatedDocument: Story = {
  ...page('/documents', { setup: () => { addCongVan(); holdingRun('cong-van-gia-han', 'Fill the letter'); return '/document/cong-van-gia-han' } }),
  name: 'Agent on a templated document a run holds, after Edit anyway, opens that run and starts no other',
  play: () => askWhileHeld('Fill the letter'),
}

export const AgentNewChatOnHeldDeck: Story = {
  ...page('/documents', { setup: () => { addDeck(); holdingRun('market-entry-deck', 'Tighten the deck'); return '/document/market-entry-deck' } }),
  name: 'A new chat on a deck a run holds starts nothing and points to that run, until the deck chip is removed',
  play: async () => {
    await editAnyway()
    const newChat = async () => {
      await userEvent.click(await within(await panel()).findByRole('button', { name: /, chat history$/ }))
      await userEvent.click(await screen.findByRole('menuitem', { name: /New chat/ }))
      await waitFor(async () => expect(within(await panel()).getByRole('group', { name: 'Context' })).toHaveTextContent(/Thâm nhập/))
      return panel()
    }
    await openPanel()
    await waitFor(async () => expect(within(await panel()).getByRole('button', { name: 'Tighten the deck, chat history' })).toBeInTheDocument())
    let root = await newChat()
    const sessions = getState().agentSessions.length
    const chats = getState().runs.filter(r => r.kind === 'chat').length
    const box = within(root).getByRole('textbox')
    await userEvent.type(box, 'Add a closing slide{Enter}')
    await waitFor(() => expect(within(root).getByText('Legan is still working on this document.')).toBeVisible())
    expect(box).toHaveValue('Add a closing slide')
    expect(getState().agentSessions.length).toBe(sessions)
    expect(getState().runs.filter(r => r.kind === 'chat').length).toBe(chats)
    await userEvent.click(within(root).getByRole('button', { name: 'Open its chat' }))
    await waitFor(async () => expect(within(await panel()).getByRole('button', { name: 'Tighten the deck, chat history' })).toBeInTheDocument())
    root = await newChat()
    await userEvent.click(within(within(root).getByRole('group', { name: 'Context' })).getByRole('button', { name: /^Remove/ }))
    const general = within(root).getByRole('textbox')
    await userEvent.clear(general)
    await userEvent.type(general, 'What is due this week?{Enter}')
    await waitFor(() => expect(getState().runs.filter(r => r.kind === 'chat').length).toBe(chats + 1))
    expect(within(await panel()).queryByText('Legan is still working on this document.')).toBeNull()
  },
}

const replyBox = (root: Element) => root.querySelector<HTMLElement>('.as-reply')!
const optionNames = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Chat options' }))
  const names = [...(await screen.findByRole('menu')).querySelectorAll('[role^=menuitem]')].map(el => el.textContent.trim())
  await userEvent.keyboard('{Escape}')
  return names
}

export const AgentPanelSessionModel: Story = {
  ...page(PATH, { setup: () => { update(s => ({ computer: { ...demoComputer(), ...s.computer, status: 'online' } })); withSession('done')(); return openWith(PATH, { issue: ISSUE, session: 'ses-panel-story' })() } }),
  name: 'Agent panel shows the conversation’s model by Send, and a pick there keeps it',
  play: async () => {
    const root = await panel()
    const chip = await within(replyBox(root)).findByRole('button', { name: 'Model: Sonnet' })
    expect((await optionNames()).some(name => name.startsWith('Model'))).toBe(false)
    await userEvent.click(chip)
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Haiku' }))
    await waitFor(() => expect(getState().agentSessions.find(s => s.id === 'ses-panel-story')!.model).toBe('haiku'))
    expect(within(replyBox(root)).getByRole('button', { name: 'Model: Haiku' })).toBeInTheDocument()
  },
}

export const AgentPanelSessionModelDark: Story = { ...AgentPanelSessionModel, name: 'Agent panel shows the conversation’s model by Send, dark', globals: { theme: 'dark' }, play: async () => { await within(replyBox(await panel())).findByRole('button', { name: 'Model: Sonnet' }) } }

export const AgentPanelChatModel: Story = {
  ...page(PATH, { setup: openWith(PATH, { issue: ISSUE }) }),
  name: 'Agent panel’s new chat shows Work’s default model by Send, and a pick there is Work’s default too',
  play: async () => {
    const root = await panel()
    const shown = getState().agentModel || 'Claude Opus'
    const chip = await within(replyBox(root)).findByRole('button', { name: 'Model: ' + shown.replace(/^Claude /, '') })
    await userEvent.click(chip)
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Haiku' }))
    await waitFor(() => expect(getState().agentModel).toBe('Claude Haiku'))
    expect(within(replyBox(root)).getByRole('button', { name: 'Model: Haiku' })).toBeInTheDocument()
  },
}

const CLAUDE_THERE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null } as const
const CODEX_THERE = { id: 'codex', name: 'Codex', version: '0.177.3', model: null, models: ['gpt-6-luna'] }
const GROK_THERE = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null, models: ['model-one'] }
const computerWith = (id: string, name: string, ...agents: Computer['agents']): Computer => ({ id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-18T09:40:00.000Z', runnerVersion: '0.3.0', updateAvailable: false, agents })
let asked: string[] = []

const without = (agent: 'codex' | 'grok', model: string, picked: Computer) => page(PATH, {
  setup: () => {
    const computers = [picked, computerWith('mach_desk', 'Office desktop', CLAUDE_THERE, CODEX_THERE)]
    update(s => ({ computers, computer: { ...s.computer, machine: 'mach_desk', agent: 'claude', models: {}, routes: {} }, agentAccounts: [], aiSources: [], hubs: [], hubUses: [], workView: { ...s.workView, runWith: { agent, model, machine: picked.id, pickedAgent: true } } }))
    return openWith(PATH, {})()
  },
  beforeEach: () => {
    asked = []
    const pending = () => new Promise<never>(() => {})
    scriptRuns({ start: ({ agent: given }) => { asked.push(String(given)); return pending() }, stop: pending, answer: pending, rerun: pending })
    scriptWillRun(async ({ pick }) => pick?.agent === agent
      ? { chosen: null, waiting: null, refused: { reason: 'machine_unknown', text: 'That computer can’t use this account. Choose another computer, then send it again.', machine: null, account: null } }
      : { chosen: { agent: 'claude', source: null, label: null, model: null, machine: picked.id, account: null, reason: 'picked', because: 'picked' }, waiting: null, refused: null })
    return () => { scriptRuns(null); scriptWillRun(null) }
  },
})
const withoutCodex = (picked: Computer) => without('codex', 'gpt-6-luna', picked)

export const AgentPanelAgentNotThere: Story = {
  ...withoutCodex(computerWith('mach_studio', 'Studio Mac', CLAUDE_THERE)),
  name: 'Agent panel says that the picked computer doesn’t have the picked agent',
  play: async () => {
    const root = within(await panel())
    await waitFor(() => expect(root.getByText('Codex isn’t installed on “Studio Mac”.')).toBeVisible())
    await expect(root.getByRole('button', { name: 'Choose Claude Code' })).toBeVisible()
  },
}

export const AgentPanelAgentNotThereDark: Story = { ...AgentPanelAgentNotThere, name: 'Agent panel, the picked agent is missing, dark', globals: { theme: 'dark' } }

export const AgentPanelAnotherAgentThere: Story = {
  ...AgentPanelAgentNotThere,
  name: 'Agent panel sends with another agent only after it is chosen',
  play: async () => {
    const root = within(await panel())
    const box = await root.findByRole('textbox', { name: 'Ask Legan' })
    await root.findByRole('button', { name: 'Choose Claude Code' })
    await userEvent.type(box, 'Summarize the client call{Enter}')
    await expect(asked).toEqual([])
    await expect(box).toHaveValue('Summarize the client call')
    await userEvent.click(root.getByRole('button', { name: 'Choose Claude Code' }))
    await waitFor(() => expect(root.queryByText('Codex isn’t installed on “Studio Mac”.')).toBeNull())
    await expect(getState().workView?.runWith).toMatchObject({ agent: 'claude', machine: 'mach_studio', pickedAgent: true })
    await waitFor(() => expect(box).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(asked).toEqual(['claude']))
  },
}

export const AgentPanelTwoOtherAgents: Story = {
  ...withoutCodex({ ...computerWith('mach_mini', 'Workshop mini', CLAUDE_THERE, GROK_THERE), os: 'Ubuntu 24.04' }),
  name: 'Agent panel offers each agent that is ready on the picked computer',
  play: async () => {
    const root = within(await panel())
    await waitFor(() => expect(root.getByText('Codex isn’t installed on “Workshop mini”.')).toBeVisible())
    await expect(root.getAllByRole('button', { name: /^Choose / }).map(button => button.textContent)).toEqual(['Choose Claude Code', 'Choose Grok Build'])
  },
}

export const AgentPanelTwoOtherAgentsAt360: Story = {
  ...inFrame('pages--agent-panel-two-other-agents', 360, 'Agent panel on a phone'),
  name: 'Agent panel offers two other agents at 360px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--agent-panel-two-other-agents', found => found.body.textContent!.includes('Choose Grok Build'))
    const foot = doc.querySelector('.ap-foot')!
    await expect(foot.scrollWidth).toBeLessThanOrEqual(foot.clientWidth)
    const { left, right } = foot.getBoundingClientRect()
    for (const button of [...foot.querySelectorAll('button')].filter(one => one.textContent.startsWith('Choose '))) {
      const box = button.getBoundingClientRect()
      await expect(box.left).toBeGreaterThanOrEqual(left)
      await expect(box.right).toBeLessThanOrEqual(right)
      await expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth)
    }
  },
}

export const AgentPanelAgentOnlyOnLinux: Story = {
  ...without('grok', 'model-one', computerWith('mach_studio', 'Studio Mac', CLAUDE_THERE, { ...GROK_THERE, problem: 'not_on_mac' })),
  name: 'Agent panel says that the picked agent works only on Linux, and offers one that is ready there',
  play: async () => {
    const root = within(await panel())
    await waitFor(() => expect(root.getByText('Legan works with Grok Build only on Linux.')).toBeVisible())
    await expect(root.queryByText(/isn’t installed on|can’t use this account/)).toBeNull()
    await expect(root.getAllByRole('button', { name: /^Choose / }).map(button => button.textContent)).toEqual(['Choose Claude Code'])
    await userEvent.type(await root.findByRole('textbox', { name: 'Ask Legan' }), 'Summarize the client call{Enter}')
    await expect(asked).toEqual([])
  },
}

const motionOf = (root: Element) => root.closest<HTMLElement>('.ap-motion')!
const reducing = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export const AgentShortcut: Story = {
  ...page('/project/q1-launch'),
  name: 'Mod J opens and closes Agent on a page with an Agent button, with no motion',
  play: async () => {
    await screen.findByRole('button', { name: 'Agent' })
    await userEvent.keyboard('{Control>}j{/Control}')
    const root = await panel()
    expect(motionOf(root)).toHaveAttribute('data-instant')
    await waitFor(() => expect(root.contains(document.activeElement)).toBe(true))
    await userEvent.keyboard('{Control>}j{/Control}')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
  },
}

export const AgentPanelMotion: Story = {
  ...page(PATH),
  name: 'Agent opens from its button with a short fade and scale, and closes faster',
  play: async () => {
    const root = await openPanel()
    const wrap = motionOf(root)
    expect(wrap).not.toHaveAttribute('data-instant')
    expect(getComputedStyle(wrap).transitionProperty).toBe('opacity, transform')
    expect(getComputedStyle(wrap).transitionDuration).toBe('0.2s, 0.2s')
    expect(wrap.style.getPropertyValue('--ap-origin')).toMatch(/^\d+px \d+px$/)
    await userEvent.click(within(root).getByRole('button', { name: 'Close agent' }))
    if (!reducing()) {
      expect(wrap).toHaveAttribute('data-leaving')
      expect(getComputedStyle(wrap).transitionDuration).toMatch(/^0\.15s(, 0\.15s)?$/)
    }
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
  },
}

export const AgentPanelReopenMidClose: Story = {
  ...page(PATH),
  name: 'Agent reopened while it is closing turns back from where it is',
  play: async () => {
    const root = await openPanel()
    const wrap = motionOf(root)
    within(root).getByRole('button', { name: 'Close agent' }).click()
    await waitFor(() => expect(wrap, 'the panel is closing').toHaveAttribute('data-leaving'))
    const agent = screen.getByRole('button', { name: 'Agent' })
    expect(agent.closest('[inert]'), 'the Agent button can be pressed while the panel closes').toBeNull()
    agent.click()
    await waitFor(() => expect(wrap, 'the panel turns back').not.toHaveAttribute('data-leaving'))
    const again = await panel()
    expect(motionOf(again)).toBe(wrap)
  },
}
