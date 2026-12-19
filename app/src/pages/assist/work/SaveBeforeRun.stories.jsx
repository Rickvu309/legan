import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.js'
import { demoComputer } from '../../../lib/agent/computer.js'
import { page, pageParameters } from '../../StoryPage.jsx'
import { scriptRuns } from '../replies.js'
import { followUp, runAgain, scriptSaves } from '../sessions.js'

export default {
  title: 'Pages/Save before run',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString()
const DOC = 'doc-save-1'
const ASK = 'Make this shorter'
const EDIT = ' Cups sold out by noon.'

const note = () => ({
  id: DOC, title: 'Kiosk sales note', team: 'mkt', draft: false, issue: null, owner: getState().session.me, pinned: false, project: 'q1-launch',
  visibility: 'Marketing', createdBy: 'legan', updatedAt: '2026-12-16T09:40:00.000Z', updatedBy: 'legan',
  body: [
    { id: 'save-p0', type: 'p', text: 'A short note for the store leads.' },
    { id: 'save-p1', type: 'p', text: 'Revenue grew 12% in March.' },
  ],
})

const DONE = {
  runs: [{ id: 'run-save-1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
  end: { id: 'run-save-1-end', runId: 'run-save-1', at: ago(30), type: 'response', body: 'The note is ready.' },
}

const FAILED = {
  runs: [{ id: 'run-save-1', state: 'failed', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
  end: { id: 'run-save-1-end', runId: 'run-save-1', at: ago(30), type: 'error', body: 'The note couldn’t be written.' },
}

function saveSession({ runs, end } = DONE) {
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    documents: [note(), ...s.documents],
    agentSessions: [{
      id: 'story-save', issue: null, document: DOC, documents: [DOC], project: null, title: 'Kiosk sales note', creator: s.session.me,
      createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: 'story-save', plan: null, folder: 'work-story-save',
      runs,
      activities: [
        { id: 'run-save-1-ask', runId: 'run-save-1', at: ago(40), type: 'prompt', body: 'Write a short sales note for the store leads.' },
        end,
      ],
    }, ...s.agentSessions],
  }))
  return '/workbench/story-save?pane=' + DOC
}

const bodyText = () => getState().documents.find(d => d.id === DOC)?.body.map(b => b.text).join('\n') ?? ''

let server = null

const saveStory = (name, save, play, setup = saveSession) => ({
  ...page('/workbench', { setup }),
  name,
  beforeEach: () => {
    localStorage.removeItem('legan.split.work-session')
    server = { calls: [], saves: [] }
    scriptRuns({
      start: async input => {
        server.calls.push({ input, saves: server.saves.map(x => ({ ...x })), body: bodyText() })
        return { run: { id: 'run-save-2', requestId: input.requestId, state: 'queued' } }
      },
      rerun: async (id, input) => {
        server.calls.push({ rerun: id, input, saves: server.saves.map(x => ({ ...x })) })
        return { run: { id: 'run-save-2', requestId: input.requestId, state: 'queued' } }
      },
    })
    scriptSaves(async id => {
      server.saves.push({ id, body: bodyText() })
      return save(id)
    })
    return () => { scriptRuns(null); scriptSaves(null) }
  },
  play,
})

async function editThenAsk(canvasElement) {
  const pane = within(await screen.findByRole('complementary', { name: 'Document pane' }))
  const block = await waitFor(() => pane.getByText('Revenue grew 12% in March.', { selector: '[data-block]' }))
  block.focus()
  const range = document.createRange()
  range.selectNodeContents(block)
  range.collapse(false)
  getSelection().removeAllRanges()
  getSelection().addRange(range)
  await userEvent.keyboard(EDIT)
  const c = within(canvasElement)
  const box = c.getByRole('textbox', { name: 'Reply' })
  await userEvent.click(box)
  await userEvent.type(box, ASK)
  await userEvent.keyboard('{Enter}')
  return c
}

export const SaveBeforeRun = saveStory('Save before run, edit then ask', async () => ({ status: 'saved', rev: 2 }), async ({ canvasElement }) => {
  await editThenAsk(canvasElement)
  await waitFor(() => expect(server.calls).toHaveLength(1))
  const [call] = server.calls
  await expect(call.input.documentId).toBe(DOC)
  await expect(call.saves.map(x => x.id)).toEqual([DOC])
  await expect(call.saves[0].body).toContain(EDIT.trim())
  await expect(call.body).toContain(EDIT.trim())
})

export const SaveBeforeRunRefused = saveStory('Save before run, save refused', async () => {
  throw Object.assign(new Error('You can’t edit this document.'), { code: 'forbidden', status: 403 })
}, async ({ canvasElement }) => {
  const c = await editThenAsk(canvasElement)
  await waitFor(() => expect(server.saves.map(x => x.id)).toContain(DOC))
  const bubble = (await waitFor(() => c.getByText(ASK, { selector: '.as-bubble' }))).closest('.ses-prompt')
  await waitFor(() => expect(within(bubble).getByText('Not sent. Your edits to “Kiosk sales note” weren’t saved.')).toBeVisible())
  await expect(server.calls).toHaveLength(0)
  await expect(within(bubble).getByRole('button', { name: 'Try again' })).toBeVisible()
})

const refused = async () => {
  throw Object.assign(new Error('You can’t edit this document.'), { code: 'forbidden', status: 403 })
}

export const SaveBeforeRunRefusedStill = saveStory('Save before run, save refused, still', refused, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await waitFor(() => expect(c.getByText('Not sent. Your edits to “Kiosk sales note” weren’t saved.')).toBeVisible())
  await expect(server.calls).toHaveLength(0)
}, () => {
  const to = saveSession()
  followUp('story-save', ASK, { documentId: DOC })
  return to
})

export const SaveBeforeRunRerunRefused = saveStory('Save before run, try again refused', refused, async ({ canvasElement }) => {
  const end = await waitFor(() => canvasElement.querySelector('.ses-end'))
  await userEvent.click(within(end).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.saves.map(x => x.id)).toContain(DOC))
  const shownEnd = () => within(canvasElement.querySelector('.ses-end') ?? end)
  await waitFor(() => expect(shownEnd().getByRole('alert')).toHaveTextContent('Your edits to “Kiosk sales note” weren’t saved.'))
  await expect(server.calls).toHaveLength(0)
  await expect(shownEnd().getByText('The note couldn’t be written.')).toBeVisible()
}, () => saveSession(FAILED))

export const SaveBeforeRunRerunRefusedStill = saveStory('Save before run, try again refused, still', refused, async ({ canvasElement }) => {
  const end = await waitFor(() => canvasElement.querySelector('.ses-end'))
  await waitFor(() => expect(within(end).getByRole('alert')).toHaveTextContent('Your edits to “Kiosk sales note” weren’t saved.'))
  await expect(server.calls).toHaveLength(0)
}, () => {
  const to = saveSession(FAILED)
  runAgain('story-save')
  return to
})

let held = null

export const SaveBeforeRunRerunRefusedLine = saveStory('Save before run, try again refused, line goes', () => new Promise((_, fail) => { held = fail }), async ({ canvasElement }) => {
  const end = await waitFor(() => canvasElement.querySelector('.ses-end'))
  held = null
  await userEvent.click(within(end).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(canvasElement.querySelector('.ses-rerun')).toHaveTextContent(/^First try couldn’t finish at .+\. Ran again at .+\.$/))
  await expect(canvasElement.querySelector('.ses-end')).toBeNull()
  await expect(within(canvasElement).queryByRole('button', { name: 'Try again' })).toBeNull()
  const row = (await within(canvasElement).findByRole('link', { name: /^Kiosk sales note/ })).closest('.wsess-item')
  await waitFor(() => expect(row).toHaveClass('is-running'))
  await expect(row).toHaveTextContent('Starting…')
  await expect(canvasElement.querySelector('.as-sess-mark .wsess-spinner')).not.toBeNull()
  const options = within(canvasElement).getByRole('button', { name: 'Session options' })
  await userEvent.click(options)
  const menu = await screen.findByRole('menu')
  await expect(within(menu).queryByRole('menuitem', { name: 'Run again' })).toBeNull()
  await expect(within(menu).queryByRole('menuitem', { name: 'Stop' })).toBeNull()
  await userEvent.click(options)
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  await waitFor(() => expect(held).not.toBeNull())
  held(Object.assign(new Error('You can’t edit this document.'), { code: 'forbidden', status: 403 }))
  await waitFor(() => expect(canvasElement.querySelector('.ses-rerun')).toBeNull())
  const back = await waitFor(() => { const el = canvasElement.querySelector('.ses-end'); expect(el).not.toBeNull(); return el })
  await waitFor(() => expect(within(back).getByRole('alert')).toHaveTextContent('Your edits to “Kiosk sales note” weren’t saved.'))
  await expect(within(back).getByRole('button', { name: 'Try again' })).toBeVisible()
  await waitFor(() => expect(row).toHaveClass('is-failed'))
  await expect(row).toHaveTextContent('The note couldn’t be written.')
  await expect(canvasElement.querySelector('.as-sess-mark .wsess-spinner')).toBeNull()
  await userEvent.click(options)
  const again = await screen.findByRole('menuitem', { name: 'Run again' })
  await waitFor(() => expect(again).toBeVisible())
  await userEvent.click(options)
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  await expect(server.calls).toHaveLength(0)
}, () => saveSession(FAILED))
