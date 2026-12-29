import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentRun, AgentSession } from '../../../../../shared/index.ts'
import type { AppState } from '../../../lib/store.ts'
import type { createApi } from '../../../lib/remote/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { getRoute } from '../../../lib/router.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { addServerDocuments } from '../../workspace/documents/storySetups.ts'
import { scriptRuns } from '../replies.ts'
import { scriptSaves } from '../sessions.ts'

type WithRequestId = Parameters<ReturnType<typeof createApi>['runs']['start']>[0]

export default {
  title: 'Pages/Deck from a report',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>
type Input = WithRequestId & { sessionId?: string; documentId?: string | null; issueId?: string; sources?: string[]; message?: string }
type Save = { id: string; body: string; done: boolean }
type Saving = { starts: { input: Input; saved: Save[] }[]; saves: Save[]; held: Promise<unknown>; release?: (value?: unknown) => void }

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const REPORT = 'doc-run-1'
const TITLE = 'Land rights memo'
const ASK = 'Make a deck from ' + TITLE
const ACTION = 'Make a deck from this'

const thread = (id: string, over: Partial<AgentSession> = {}) => (s: AppState): AgentSession => ({
  id, issue: null, document: REPORT, documents: [REPORT], project: null, title: 'Plan the alert email', creator: s.session.me,
  createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: id + '-r1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: id + '-ask', runId: id + '-r1', at: ago(40), type: 'prompt', body: 'Write the land rights memo.' },
    { id: id + '-end', runId: id + '-r1', at: ago(30), type: 'response', body: 'The plan is ready.' },
  ],
  ...over,
})

const online = (s: AppState) => ({ computer: { ...demoComputer(), ...s.computer, status: 'online' as const } })

const reportWith = (threads: (s: AppState) => AgentSession[]) => () => {
  addServerDocuments()
  update(s => ({ ...online(s), agentSessions: [...threads(s), ...s.agentSessions] }))
  return '/document/' + REPORT
}

let server: { starts: Input[]; answers: string[]; down: boolean } | null = null

const deckStory = (name: string, setup: () => string, play: Story['play']) => ({
  ...page('/documents', { setup }),
  name,
  beforeEach: () => {
    server = { starts: [], answers: [], down: false }
    scriptRuns({
      start: async (input: Input) => {
        server!.starts.push(input)
        if (server!.down) throw Object.assign(new Error('Legan can’t be reached.'), { network: true })
        const id = 'run-deck-from-' + server!.starts.length
        const at = new Date().toISOString()
        const { sessionId } = input
        if (sessionId && !getState().agentSessions.some(x => x.id === sessionId)) update(s => ({
          agentSessions: [{ ...thread(sessionId)(s), issue: input.issueId ?? null, document: null, documents: [], title: ASK, createdAt: at, seenAt: at, runs: [], activities: [] }, ...s.agentSessions],
        }))
        update(s => ({
          agentRuns: [{ id, session: input.sessionId, state: 'queued', document: input.documentId ?? null, sources: input.sources ?? [], inputs: (input.sources ?? []).map(doc => ({ fileId: 'ref-' + doc, path: 'reference/' + TITLE + '.md', document: doc })) } as AgentRun, ...(s.agentRuns ?? [])],
          agentSessions: s.agentSessions.map((x): AgentSession => x.id !== input.sessionId ? x : {
            ...x,
            runs: [...x.runs, { id, requestId: input.requestId, state: 'queued', startedAt: at, agent: 'claude', model: 'sonnet' }],
            activities: [...x.activities, { id: id + '-ask', runId: id, requestId: input.requestId, at, type: 'prompt', body: input.message }],
          }),
        }))
        return { run: { id, requestId: input.requestId, state: 'queued' } }
      },
      answer: async (run: string, { text }: { text: string }) => {
        server!.answers.push(text)
        return { run: { id: run, state: 'queued' } }
      },
    } as unknown as Scripted)
    return () => scriptRuns(null)
  },
  play,
})

const openMenu = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Document options' }))
  return screen.findByRole('menu')
}

const pick = async (canvasElement: HTMLElement) => {
  const menu = await openMenu(canvasElement)
  await userEvent.click(within(menu).getByRole('menuitem', { name: ACTION }))
}

const makeDeck = async (canvasElement: HTMLElement) => {
  await pick(canvasElement)
  await waitFor(() => expect(server!.starts).toHaveLength(1))
  const input = server!.starts[0]!
  await expect(input.message).toBe(ASK)
  await expect(input.sources).toEqual([REPORT])
  await expect(input.documentId ?? null).toBeNull()
  return input
}

const namesReport = async (canvasElement: HTMLElement, sessionId: string) => {
  await waitFor(() => expect(getRoute().path).toBe('/workbench/' + sessionId))
  const sent = await waitFor(() => within(within(canvasElement).getByText(ASK, { selector: '.as-bubble' }).closest<HTMLElement>('.ses-prompt')!).getByRole('group', { name: 'Sent with' }))
  await expect(within(sent).getByRole('link', { name: TITLE })).toHaveAttribute('href', expect.stringContaining('/document/' + REPORT))
}

export const DeckFromReportNewChat = deckStory('Deck from a report, a new Work chat', reportWith(() => []), async ({ canvasElement }) => {
  const before = getState().agentSessions.map(x => x.id)
  const { sessionId, issueId } = await makeDeck(canvasElement)
  await expect(issueId ?? null).toBeNull()
  await expect(before).not.toContain(sessionId)
  await namesReport(canvasElement, sessionId!)
  const made = getState().agentSessions.filter(x => !before.includes(x.id))
  await expect(made.map(x => x.id)).toEqual([sessionId])
  await expect(made[0]!.activities.filter(a => a.type === 'prompt').map(a => a.body)).toEqual([ASK])
  await expect(server!.starts).toHaveLength(1)
})

export const DeckFromReportChat = deckStory('Deck from a report, the Work chat that made it', reportWith(s => [thread('ses-report-chat')(s)]), async ({ canvasElement }) => {
  const input = await makeDeck(canvasElement)
  await expect(input.sessionId).toBe('ses-report-chat')
  await namesReport(canvasElement, 'ses-report-chat')
})

export const DeckFromReportWorkItem = deckStory('Deck from a report, the work item it came from', reportWith(s => [thread('ses-report-item', { issue: s.issues[0]!.id, title: s.issues[0]!.title })(s)]), async ({ canvasElement }) => {
  const input = await makeDeck(canvasElement)
  await expect(input.sessionId).toBe('ses-report-item')
  await expect(input.issueId).toBe(getState().issues[0]!.id)
  await namesReport(canvasElement, 'ses-report-item')
})

const QUESTION = 'Which land plots should the memo cover?'
const waits = (id: string) => (s: AppState): AgentSession => {
  const asked = thread(id)(s)
  return { ...asked, runs: [{ ...asked.runs[0]!, state: 'waiting_input' }], activities: [asked.activities[0]!, { id: id + '-end', runId: id + '-r1', at: ago(30), type: 'elicitation', body: QUESTION }] }
}

export const DeckFromReportWhileAsked = deckStory('Deck from a report whose chat waits for an answer, the deck is new work with the report and no answer', reportWith(s => [waits('ses-report-asked')(s)]), async ({ canvasElement }) => {
  const input = await makeDeck(canvasElement)
  await expect(input.sessionId).toBe('ses-report-asked')
  await expect(server!.answers).toEqual([])
  await namesReport(canvasElement, 'ses-report-asked')
  await expect(within(canvasElement).getByText(QUESTION)).toBeVisible()
})

export const DeckFromReportWhileAskedOffline = deckStory('Deck from a report whose chat waits for an answer, sent again after a reload, is still no answer', reportWith(s => [waits('ses-report-later')(s)]), async ({ canvasElement }) => {
  server!.down = true
  const first = await makeDeck(canvasElement)
  await within(canvasElement).findByText('Not sent. You’re offline.')
  update({ pendingReplies: {}, olderReplies: {} })
  server!.down = false
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server!.starts).toHaveLength(2))
  await expect(server!.starts[1]).toMatchObject({ requestId: first.requestId, message: ASK, sources: [REPORT] })
  await expect(server!.answers).toEqual([])
  await namesReport(canvasElement, 'ses-report-later')
})

export const DeckFromReportNotForDecks = deckStory('Deck from a report, not offered on a deck', () => {
  addServerDocuments()
  return '/document/deck-run-1'
}, async ({ canvasElement }) => {
  const menu = await openMenu(canvasElement)
  await expect(await within(menu).findByRole('menuitem', { name: 'Duplicate' })).toBeInTheDocument()
  await expect(within(menu).queryByRole('menuitem', { name: ACTION })).toBeNull()
})

export const DeckFromReportNotForViewers = deckStory('Deck from a report, not offered to someone who cannot start work', () => {
  const to = reportWith(() => [])()
  update(s => ({ people: s.people.map(p => p.id === s.session.me ? { ...p, role: 'Guest' } : p) }))
  return to
}, async ({ canvasElement }) => {
  const menu = await openMenu(canvasElement)
  await expect(await within(menu).findByRole('menuitem', { name: 'Duplicate' })).toBeInTheDocument()
  await expect(within(menu).queryByRole('menuitem', { name: ACTION })).toBeNull()
})

function Then({ run }: { run: () => Promise<void> }) {
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
const openOptions = async () => {
  for (let i = 0; i < 200; i++) {
    const button = document.querySelector<HTMLElement>('button[aria-label="Document options"]')
    if (button) { button.click(); return }
    await new Promise(ok => setTimeout(ok, 25))
  }
}
const MenuStillBase = deckStory('Deck from a report, in the document menu', reportWith(() => []), async () => {
  const menu = await screen.findByRole('menu')
  await expect(await within(menu).findByRole('menuitem', { name: ACTION })).toBeInTheDocument()
})
export const DeckFromReportMenu: Story = { ...MenuStillBase, render: (...args: Parameters<typeof MenuStillBase.render>) => <>{MenuStillBase.render(...args)}<Then run={openOptions} /></> }

const EDIT = ' Keep the send before noon.'
const reportText = () => getState().documents.find(d => d.id === REPORT)?.body!.map((b: { id: string; text?: string }) => b.text).join('\n') ?? ''

let saving: Saving | null = null

export const DeckFromReportSavesFirst: Story = {
  ...page('/documents', { setup: reportWith(s => [thread('ses-report-save')(s)]) }),
  name: 'Deck from a report, the run waits for the report to save',
  beforeEach: () => {
    let release: Saving['release']
    saving = { starts: [], saves: [], held: new Promise(ok => { release = ok }) }
    saving.release = release
    scriptRuns({
      start: async (input: Input) => {
        saving!.starts.push({ input, saved: saving!.saves.filter(x => x.done).map(x => ({ ...x })) })
        return { run: { id: 'run-deck-save', requestId: input.requestId, state: 'queued' } }
      },
    } as unknown as Scripted)
    scriptSaves(async id => {
      const save = { id, body: reportText(), done: false }
      saving!.saves.push(save)
      await saving!.held
      save.done = true
      return { status: 'saved', rev: 2 }
    })
    return () => { scriptRuns(null); scriptSaves(null) }
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const block = await waitFor(() => c.getByText('Land rent of 248 million VND is due on Jan 15.', { selector: '[data-block]' }))
    block.focus()
    const range = document.createRange()
    range.selectNodeContents(block)
    range.collapse(false)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    await userEvent.keyboard(EDIT)
    await pick(canvasElement)
    await waitFor(() => expect(saving!.saves.map(x => x.id)).toContain(REPORT))
    await new Promise(ok => setTimeout(ok, 150))
    await expect(saving!.starts).toHaveLength(0)
    saving!.release!()
    await waitFor(() => expect(saving!.starts).toHaveLength(1))
    const call = saving!.starts[0]!
    await expect(call.input.sources).toEqual([REPORT])
    await expect(call.saved.map(x => x.id)).toContain(REPORT)
    await expect(call.saved.find(x => x.id === REPORT)!.body).toContain(EDIT.trim())
  },
}
