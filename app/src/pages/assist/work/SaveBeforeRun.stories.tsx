import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentSession, Doc, SessionActivity } from '../../../../../shared/index.ts'
import type { createApi } from '../../../lib/remote/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { scriptRuns } from '../replies.ts'
import { followUp, retryStart, runAgain, scriptSaves } from '../sessions.ts'

type WithRequestId = Parameters<ReturnType<typeof createApi>['runs']['start']>[0]

export default {
  title: 'Pages/Save before run',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>
type SaveFn = NonNullable<Parameters<typeof scriptSaves>[0]>
type Ending = { runs: AgentSession['runs']; end: SessionActivity }
type Call = { input: WithRequestId & { documentId?: string }; saves: { id: string; body: string }[]; body?: string; rerun?: string }

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const DOC = 'doc-save-1'
const ASK = 'Make this shorter'
const EDIT = ' Cups sold out by noon.'

const note = (): Doc => ({
  id: DOC, title: 'Kiosk sales note', team: 'mkt', draft: false, issue: null, owner: getState().session.me, pinned: false, project: 'q1-launch',
  visibility: 'Advisory', createdBy: 'legan', updatedAt: '2026-12-16T09:40:00.000Z', updatedBy: 'legan',
  body: [
    { id: 'save-p0', type: 'p', text: 'A short note for the store leads.' },
    { id: 'save-p1', type: 'p', text: 'Revenue grew 12% in March.' },
  ],
})

const DONE: Ending = {
  runs: [{ id: 'run-save-1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
  end: { id: 'run-save-1-end', runId: 'run-save-1', at: ago(30), type: 'response', body: 'The note is ready.' },
}

const FAILED: Ending = {
  runs: [{ id: 'run-save-1', state: 'failed', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
  end: { id: 'run-save-1-end', runId: 'run-save-1', at: ago(30), type: 'error', body: 'The note couldn’t be written.' },
}

function saveSession({ runs, end }: Ending = DONE) {
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' as const },
    documents: [note(), ...s.documents],
    agentSessions: [{
      id: 'story-save', issue: null, document: DOC, documents: [DOC], project: null, title: 'Kiosk sales note', creator: s.session.me,
      createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: 'story-save', plan: null, folder: 'work-story-save',
      runs,
      activities: [
        { id: 'run-save-1-ask', runId: 'run-save-1', at: ago(40), type: 'prompt', body: 'Write a short sales note for the store leads.' },
        end,
      ],
    } satisfies AgentSession, ...s.agentSessions],
  }))
  return '/workbench/story-save?pane=' + DOC
}

const bodyText = () => getState().documents.find(d => d.id === DOC)?.body!.map((b: { id: string; text?: string }) => b.text).join('\n') ?? ''

let server: { calls: Call[]; saves: { id: string; body: string }[] } | null = null

const saveStory = (name: string, save: SaveFn, play: Story['play'], setup: () => string = saveSession): Story => ({
  ...page('/workbench', { setup }),
  name,
  beforeEach: () => {
    localStorage.removeItem('legan.split.work-session')
    server = { calls: [], saves: [] }
    scriptRuns({
      start: async (input: Call['input']) => {
        server!.calls.push({ input, saves: server!.saves.map(x => ({ ...x })), body: bodyText() })
        return { run: { id: 'run-save-2', requestId: input.requestId, state: 'queued' } }
      },
      rerun: async (id: string, input: Call['input']) => {
        server!.calls.push({ rerun: id, input, saves: server!.saves.map(x => ({ ...x })) })
        return { run: { id: 'run-save-2', requestId: input.requestId, state: 'queued' } }
      },
    } as unknown as Scripted)
    scriptSaves(id => {
      server!.saves.push({ id, body: bodyText() })
      return save(id)
    })
    return () => { scriptRuns(null); scriptSaves(null) }
  },
  play,
})

async function editThenAsk(canvasElement: HTMLElement) {
  const pane = within(await screen.findByRole('complementary', { name: 'Document pane' }))
  const block = await waitFor(() => pane.getByText('Revenue grew 12% in March.', { selector: '[data-block]' }))
  block.focus()
  const range = document.createRange()
  range.selectNodeContents(block)
  range.collapse(false)
  getSelection()!.removeAllRanges()
  getSelection()!.addRange(range)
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
  await waitFor(() => expect(server!.calls).toHaveLength(1))
  const call = server!.calls[0]!
  await expect(call.input.documentId).toBe(DOC)
  await expect(call.saves.map(x => x.id)).toEqual([DOC])
  await expect(call.saves[0]!.body).toContain(EDIT.trim())
  await expect(call.body).toContain(EDIT.trim())
})

export const SaveBeforeRunRefused = saveStory('Save before run, save refused', async () => {
  throw Object.assign(new Error('You can’t edit this document.'), { code: 'forbidden', status: 403 })
}, async ({ canvasElement }) => {
  const c = await editThenAsk(canvasElement)
  await waitFor(() => expect(server!.saves.map(x => x.id)).toContain(DOC))
  const bubble = (await waitFor(() => c.getByText(ASK, { selector: '.as-bubble' }))).closest<HTMLElement>('.ses-prompt')!
  await waitFor(() => expect(within(bubble).getByText('Not sent. Your edits to “Kiosk sales note” weren’t saved.')).toBeVisible())
  await expect(server!.calls).toHaveLength(0)
  await expect(within(bubble).getByRole('button', { name: 'Try again' })).toBeVisible()
})

const refused = async () => {
  throw Object.assign(new Error('You can’t edit this document.'), { code: 'forbidden', status: 403 })
}

export const SaveBeforeRunRefusedStill = saveStory('Save before run, save refused, still', refused, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await waitFor(() => expect(c.getByText('Not sent. Your edits to “Kiosk sales note” weren’t saved.')).toBeVisible())
  await expect(server!.calls).toHaveLength(0)
}, () => {
  const to = saveSession()
  followUp('story-save', ASK, { documentId: DOC })
  return to
})

export const SaveBeforeRunRerunRefused = saveStory('Save before run, try again refused', refused, async ({ canvasElement }) => {
  const end = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-end')!)
  await userEvent.click(within(end).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server!.saves.map(x => x.id)).toContain(DOC))
  const shownEnd = () => within(canvasElement.querySelector<HTMLElement>('.ses-end') ?? end)
  await waitFor(() => expect(shownEnd().getByRole('alert')).toHaveTextContent('Your edits to “Kiosk sales note” weren’t saved.'))
  await expect(server!.calls).toHaveLength(0)
  await expect(shownEnd().getByText('The note couldn’t be written.')).toBeVisible()
}, () => saveSession(FAILED))

export const SaveBeforeRunRerunRefusedStill = saveStory('Save before run, try again refused, still', refused, async ({ canvasElement }) => {
  const end = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-end')!)
  await waitFor(() => expect(within(end).getByRole('alert')).toHaveTextContent('Your edits to “Kiosk sales note” weren’t saved.'))
  await expect(server!.calls).toHaveLength(0)
}, () => {
  const to = saveSession(FAILED)
  runAgain('story-save')
  return to
})

let held: ((error: Error) => void) | null = null

export const SaveBeforeRunRerunRefusedLine = saveStory('Save before run, try again refused, line goes', () => new Promise((_, fail) => { held = fail }), async ({ canvasElement }) => {
  const end = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-end')!)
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
  held!(Object.assign(new Error('You can’t edit this document.'), { code: 'forbidden', status: 403 }))
  await waitFor(() => expect(canvasElement.querySelector('.ses-rerun')).toBeNull())
  const back = await waitFor(() => { const el = canvasElement.querySelector<HTMLElement>('.ses-end'); expect(el).not.toBeNull(); return el! })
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
  await expect(server!.calls).toHaveLength(0)
}, () => saveSession(FAILED))

export const SaveBeforeRunNothingToSave = saveStory('Save before run, nothing to save', () => null, async () => {
  followUp('story-save', ASK, { documentId: DOC })
  await expect(server!.calls.map(x => x.input.documentId)).toEqual([DOC])
})

const WAITING = 'story-save-waiting'
let landed: (() => void) | null = null

export const SaveBeforeRunStopped = saveStory('Save before run, stopped while it waits', () => new Promise(resolve => { landed = () => resolve({ status: 'saved' }) }), async ({ canvasElement }) => {
  const c = within(canvasElement)
  await userEvent.click(await c.findByRole('button', { name: 'Stop responding' }))
  await waitFor(() => expect(c.getByText('You stopped this run.', { selector: '.ses-note' })).toBeVisible())
  await expect(c.getByText(ASK, { selector: '.as-bubble' })).toBeVisible()
  landed!()
  await new Promise(resolve => setTimeout(resolve, 50))
  await expect(server!.calls).toHaveLength(0)
  await userEvent.click(c.getByRole('button', { name: 'Continue' }))
  await expect(c.getByText(ASK, { selector: '.as-bubble' })).toBeVisible()
  await expect(server!.calls).toHaveLength(0)
  landed!()
  await waitFor(() => expect(server!.calls.map(x => x.input['message'])).toEqual([ASK]))
}, () => {
  saveSession()
  update(s => ({ pendingWork: { ...s.pendingWork, [WAITING]: { input: { requestId: 'req-waiting', sessionId: WAITING, title: ASK, message: ASK, agent: 'claude', documentId: DOC, issueId: null, projectId: null, model: null, machineId: 'm' }, at: ago(0), error: 'Not sent yet' } } }))
  retryStart(WAITING)
  return '/workbench/' + WAITING
})
