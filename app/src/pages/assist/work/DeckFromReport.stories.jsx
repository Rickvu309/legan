import { useEffect } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { getRoute } from '../../../lib/router.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { page, pageParameters } from '../../StoryPage.jsx'
import { addServerDocuments } from '../../workspace/documents/storySetups.js'
import { scriptRuns } from '../replies.js'
import { scriptSaves } from '../sessions.js'

export default {
  title: 'Pages/Deck from a report',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString()
const REPORT = 'doc-run-1'
const TITLE = 'Launch email plan'
const ASK = 'Make a deck from ' + TITLE
const ACTION = 'Make a deck from this'

const thread = (id, over = {}) => s => ({
  id, issue: null, document: REPORT, documents: [REPORT], project: null, title: 'Plan the launch email', creator: s.session.me,
  createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: id + '-r1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: id + '-ask', runId: id + '-r1', at: ago(40), type: 'prompt', body: 'Write the launch email plan.' },
    { id: id + '-end', runId: id + '-r1', at: ago(30), type: 'response', body: 'The plan is ready.' },
  ],
  ...over,
})

const online = s => ({ computer: { ...demoComputer(), ...s.computer, status: 'online' } })

const reportWith = threads => () => {
  addServerDocuments()
  update(s => ({ ...online(s), agentSessions: [...threads(s), ...s.agentSessions] }))
  return '/document/' + REPORT
}

let server = null

const deckStory = (name, setup, play) => ({
  ...page('/documents', { setup }),
  name,
  beforeEach: () => {
    server = { starts: [] }
    scriptRuns({
      start: async input => {
        server.starts.push(input)
        const id = 'run-deck-from-' + server.starts.length
        const at = new Date().toISOString()
        update(s => ({
          agentRuns: [{ id, session: input.sessionId, state: 'queued', document: input.documentId ?? null, sources: input.sources ?? [], inputs: (input.sources ?? []).map(doc => ({ fileId: 'ref-' + doc, path: 'reference/' + TITLE + '.md', document: doc })) }, ...(s.agentRuns ?? [])],
          agentSessions: s.agentSessions.map(x => x.id !== input.sessionId ? x : {
            ...x,
            runs: [...x.runs, { id, requestId: input.requestId, state: 'queued', startedAt: at, agent: 'claude', model: 'sonnet' }],
            activities: [...x.activities, { id: id + '-ask', runId: id, requestId: input.requestId, at, type: 'prompt', body: input.message }],
          }),
        }))
        return { run: { id, requestId: input.requestId, state: 'queued' } }
      },
    })
    return () => scriptRuns(null)
  },
  play,
})

const openMenu = async canvasElement => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Document options' }))
  return screen.findByRole('menu')
}

const pick = async canvasElement => {
  const menu = await openMenu(canvasElement)
  await userEvent.click(within(menu).getByRole('menuitem', { name: ACTION }))
}

const makeDeck = async canvasElement => {
  await pick(canvasElement)
  await waitFor(() => expect(server.starts).toHaveLength(1))
  const [input] = server.starts
  await expect(input.message).toBe(ASK)
  await expect(input.sources).toEqual([REPORT])
  await expect(input.documentId ?? null).toBeNull()
  return input
}

const namesReport = async (canvasElement, sessionId) => {
  await waitFor(() => expect(getRoute().path).toBe('/workbench/' + sessionId))
  const sent = await waitFor(() => within(within(canvasElement).getByText(ASK, { selector: '.as-bubble' }).closest('.ses-prompt')).getByRole('group', { name: 'Sent with' }))
  await expect(within(sent).getByRole('link', { name: TITLE })).toHaveAttribute('href', expect.stringContaining('/document/' + REPORT))
}

export const DeckFromReportNewChat = deckStory('Deck from a report, a new Work chat', reportWith(() => []), async ({ canvasElement }) => {
  const before = getState().agentSessions.map(x => x.id)
  await pick(canvasElement)
  const made = await waitFor(() => {
    const found = getState().agentSessions.find(x => !before.includes(x.id))
    expect(found).toBeTruthy()
    return found
  })
  await expect(made.issue ?? null).toBeNull()
  await expect(made.document ?? null).toBeNull()
  await expect(made.sources).toEqual([REPORT])
  await expect(made.activities.find(a => a.type === 'prompt')?.body).toBe(ASK)
  await expect(server.starts).toHaveLength(0)
  await namesReport(canvasElement, made.id)
})

export const DeckFromReportChat = deckStory('Deck from a report, the Work chat that made it', reportWith(s => [thread('ses-report-chat')(s)]), async ({ canvasElement }) => {
  const input = await makeDeck(canvasElement)
  await expect(input.sessionId).toBe('ses-report-chat')
  await namesReport(canvasElement, 'ses-report-chat')
})

export const DeckFromReportWorkItem = deckStory('Deck from a report, the work item it came from', reportWith(s => [thread('ses-report-item', { issue: s.issues[0].id, title: s.issues[0].title })(s)]), async ({ canvasElement }) => {
  const input = await makeDeck(canvasElement)
  await expect(input.sessionId).toBe('ses-report-item')
  await expect(input.issueId).toBe(getState().issues[0].id)
  await namesReport(canvasElement, 'ses-report-item')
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

function Then({ run }) {
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
const openOptions = async () => {
  for (let i = 0; i < 200; i++) {
    const button = document.querySelector('button[aria-label="Document options"]')
    if (button) { button.click(); return }
    await new Promise(ok => setTimeout(ok, 25))
  }
}
const MenuStillBase = deckStory('Deck from a report, in the document menu', reportWith(() => []), async () => {
  const menu = await screen.findByRole('menu')
  await expect(await within(menu).findByRole('menuitem', { name: ACTION })).toBeInTheDocument()
})
export const DeckFromReportMenu = { ...MenuStillBase, render: (...args) => <>{MenuStillBase.render(...args)}<Then run={openOptions} /></> }

const EDIT = ' Keep the send before noon.'
const reportText = () => getState().documents.find(d => d.id === REPORT)?.body.map(b => b.text).join('\n') ?? ''

export const DeckFromReportSavesFirst = {
  ...page('/documents', { setup: reportWith(s => [thread('ses-report-save')(s)]) }),
  name: 'Deck from a report, the run waits for the report to save',
  beforeEach: () => {
    let release
    server = { starts: [], saves: [], held: new Promise(ok => { release = ok }) }
    server.release = release
    scriptRuns({
      start: async input => {
        server.starts.push({ input, saved: server.saves.filter(x => x.done).map(x => ({ ...x })) })
        return { run: { id: 'run-deck-save', requestId: input.requestId, state: 'queued' } }
      },
    })
    scriptSaves(async id => {
      const save = { id, body: reportText(), done: false }
      server.saves.push(save)
      await server.held
      save.done = true
      return { status: 'saved', rev: 2 }
    })
    return () => { scriptRuns(null); scriptSaves(null) }
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const block = await waitFor(() => c.getByText('Send the launch email to 248 recipients on Jan 15.', { selector: '[data-block]' }))
    block.focus()
    const range = document.createRange()
    range.selectNodeContents(block)
    range.collapse(false)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    await userEvent.keyboard(EDIT)
    await pick(canvasElement)
    await waitFor(() => expect(server.saves.map(x => x.id)).toContain(REPORT))
    await new Promise(ok => setTimeout(ok, 150))
    await expect(server.starts).toHaveLength(0)
    server.release()
    await waitFor(() => expect(server.starts).toHaveLength(1))
    const [call] = server.starts
    await expect(call.input.sources).toEqual([REPORT])
    await expect(call.saved.map(x => x.id)).toContain(REPORT)
    await expect(call.saved.find(x => x.id === REPORT).body).toContain(EDIT.trim())
  },
}
