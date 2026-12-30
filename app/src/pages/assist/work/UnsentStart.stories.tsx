import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ActivityItem, AgentSession } from '../../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../../lib/store.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { navigate, getRoute } from '../../../lib/router.ts'
import { scriptFiles } from '../../../lib/uploads/testing/keptUploads.ts'
import { followUp, retryStart } from '../sessions.ts'
import { scriptLocks } from '../sendLock.ts'
import { replyDraftKey, scriptRuns } from '../replies.ts'
import { extrasKey, extrasOf, keepExtras } from '../keptExtras.ts'
import { addServerDocuments } from '../../workspace/documents/storySetups.ts'
import { startKey } from '../pendingWork.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

export default {
  title: 'Pages/Unsent start',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>
type Input = { requestId: string; message: string; sources?: string[]; insteadOf?: string[]; files?: { fileId: string; name?: string }[] }

const ID = 'ses-story-unsent'
const ASK = 'Count the weekly stock and list what runs out first.'
const DELETED = 'This chat was deleted or never existed'
const now = () => new Date().toISOString()

let server: { calls: Input[]; answer: () => Promise<{ id: string; state: string }> }
const never = () => new Promise<never>(() => {})
const started = async () => ({ id: 'run-story-unsent', state: 'queued' })
const gone = () => Promise.reject(Object.assign(new Error('One of the files is gone. Attach it again.'), { code: 'file_not_found', status: 404 }))

const unsentStory = (name: string, files: Input['files'], play: Story['play'], answer = never): Story => ({
  ...page('/work', {
    setup: () => {
      const input = { requestId: 'req-story-unsent', sessionId: ID, issueId: null, documentId: null, projectId: null, title: 'Count the weekly stock', message: ASK, agent: 'claude', model: 'sonnet', machineId: 'mach-story', sources: [], ...(files && { files }) }
      update(s => ({ pendingWork: { ...s.pendingWork, [ID]: { input, at: now(), error: 'waiting' } } }))
      void retryStart(ID)
      return '/work/' + ID
    },
    beforeEach: () => {
      server = { calls: [], answer }
      scriptLocks(null)
      scriptRuns({ start: (input: Input) => { server.calls.push(input); return server.answer() } } as unknown as Scripted)
      scriptFiles(async fileId => fileId === 'file-gone')
      return () => { scriptRuns(null); scriptFiles(null); scriptLocks(undefined) }
    },
  }),
  name,
  play,
})

function reloadPage() {
  const { composerDrafts } = getState()
  reset()
  update(s => ({ session: { ...s.session, signedIn: true }, composerDrafts: { ...composerDrafts } }))
}

const row = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll<HTMLElement>('.as-work-side .wsess-item')].find(el => el.textContent.includes('Count the weekly stock'))

export const UnsentStartComesBack = unsentStory('Unsent start comes back after a reload, and Try again sends it once', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  await expect(server.calls).toHaveLength(1)

  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  await expect(c.getByText(ASK, { selector: '.as-bubble *, .as-bubble' })).toBeVisible()
  await expect(c.queryByText(DELETED)).toBeNull()
  await expect(canvasElement.querySelectorAll('.ses-callout')).toHaveLength(1)
  await expect(row(canvasElement)).toHaveTextContent('Not sent')

  server.answer = started
  await userEvent.click(c.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.calls).toHaveLength(2))
  await expect(server.calls.map(call => [call.requestId, call.message])).toEqual([['req-story-unsent', ASK], ['req-story-unsent', ASK]])
  await waitFor(() => expect(getState().composerDrafts[startKey(ID)]).toBeUndefined())
  await expect(c.queryByText('Not sent')).toBeNull()
})

export const UnsentStartArrived = unsentStory('Unsent start that did reach Legan gives way to the real chat', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  update(s => ({
    agentSessions: [{
      id: ID, issue: null, document: null, project: null, title: 'Count the weekly stock', creator: s.session.me, createdAt: now(), seenAt: now(), agent: 'claude', sessionId: null, plan: null,
      runs: [{ id: 'run-story-unsent', requestId: 'req-story-unsent', state: 'running', startedAt: now(), agent: 'claude' }],
      activities: [{ id: 'run-story-unsent-ask', requestId: 'req-story-unsent', runId: 'run-story-unsent', at: now(), type: 'prompt', body: ASK }],
    } satisfies AgentSession, ...s.agentSessions],
  }))
  await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
  await expect(c.queryByText('Not sent')).toBeNull()
  await expect(getState().composerDrafts[startKey(ID)]).toBeUndefined()
  await expect(server.calls).toHaveLength(1)
})

export const UnsentStartDiscarded = unsentStory('Unsent start is gone for good once discarded', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await userEvent.click(await c.findByRole('button', { name: 'Discard' }))
  await waitFor(() => expect(getRoute().path).toBe('/work'))
  await waitFor(() => expect(c.getByRole('textbox', { name: 'Message Legan' })).toHaveFocus())
  await waitFor(() => expect(row(canvasElement)).toBeUndefined())
  await expect(c.queryByText(DELETED)).toBeNull()
  reloadPage()
  await expect(row(canvasElement)).toBeUndefined()
  navigate('/work/' + ID)
  await c.findByText(DELETED)
})

export const UnsentStartFileGone = unsentStory('Unsent start names the attached file that is gone and sends nothing', [{ fileId: 'file-here', name: 'stock.csv' }, { fileId: 'file-gone', name: 'budget.xlsx' }], async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  server.answer = gone
  await userEvent.click(await c.findByRole('button', { name: 'Try again' }))
  await c.findByText('“budget.xlsx” is no longer in Legan, so this wasn’t sent. Start a new chat and attach it again.')
  await expect(canvasElement.querySelectorAll('.ses-callout')).toHaveLength(1)
  await expect(c.queryByText('Legan couldn’t finish')).toBeNull()
  await expect(server.calls.at(-1)!.files).toHaveLength(2)
})

export const UnsentStartFileGoneUnnamed = unsentStory('Unsent start with no file names still says a file is gone', [{ fileId: 'file-gone' }], async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  server.answer = gone
  await userEvent.click(await c.findByRole('button', { name: 'Try again' }))
  await c.findByText('A file you attached is no longer in Legan, so this wasn’t sent. Start a new chat and attach it again.')
})

export const UnsentStartReplied = unsentStory('Unsent start keeps its message and files when a reply is added', [{ fileId: 'file-1', name: 'stock.csv' }], async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  await expect(c.getByText('stock.csv')).toBeVisible()
  await userEvent.type(c.getByRole('textbox', { name: 'Reply' }), 'Use the attached file.{Enter}')
  await waitFor(() => expect(server.calls).toHaveLength(2))
  const sent = server.calls[1]!
  await expect(sent.message).toBe(ASK + '\n\nUse the attached file.')
  await expect(sent.files).toEqual([{ fileId: 'file-1', name: 'stock.csv' }])
  await expect(sent.requestId).not.toBe('req-story-unsent')
  await expect(sent.insteadOf).toEqual(['req-story-unsent'])

  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  followUp(ID, 'And this one.', { files: [{ fileId: 'file-2', name: 'prices.xlsx' }], sources: ['doc-prices'], quote: { label: 'Prices', text: 'Rice costs more.' } })
  await waitFor(() => expect(server.calls).toHaveLength(3))
  const last = server.calls[2]!
  await expect(last.message).toBe('> **Prices**\n> Rice costs more.\n\n' + ASK + '\n\nUse the attached file.\n\nAnd this one.')
  await expect(last.files!.map(file => file.name)).toEqual(['stock.csv', 'prices.xlsx'])
  await expect(last.sources).toEqual(['doc-prices'])
  await expect(last.insteadOf).toEqual(['req-story-unsent', sent.requestId])
})

const REPLY = 'Use the attached file.'
const box = (canvasElement: HTMLElement) => within(canvasElement).getByRole('textbox', { name: 'Reply' })
const down = () => Promise.reject(Object.assign(new Error('Legan can’t be reached.'), { network: true }))
const running = (requestId: string, message: string, state: 'running' | 'done' = 'running') => update(s => ({
  agentSessions: [{
    id: ID, issue: null, document: null, project: null, title: 'Count the weekly stock', creator: s.session.me, createdAt: now(), seenAt: now(), agent: 'claude', sessionId: null, plan: null,
    runs: [{ id: 'run-story-unsent', requestId, state, startedAt: now(), agent: 'claude' }],
    activities: [{ id: 'run-story-unsent-ask', requestId, runId: 'run-story-unsent', at: now(), type: 'prompt', body: message }],
  } satisfies AgentSession, ...s.agentSessions],
}))

export const UnsentStartReplyLostAnswer = unsentStory('Unsent start with a reply leaves the box empty when sending fails, and Try again is the same request', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  server.answer = down
  await userEvent.type(box(canvasElement), REPLY + '{Enter}{Enter}')
  await c.findByText('Legan couldn’t start')
  await expect(box(canvasElement)).toHaveValue('')
  await userEvent.type(box(canvasElement), '{Enter}{Enter}')
  await expect(server.calls).toHaveLength(2)
  server.answer = started
  await userEvent.click(c.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.calls).toHaveLength(3))
  await expect(server.calls[2]).toEqual(server.calls[1])
  await expect(server.calls[2]!.message).toBe(ASK + '\n\n' + REPLY)
  running(server.calls[1]!.requestId, ASK + '\n\n' + REPLY)
  await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
})

export const UnsentStartSentThrice = unsentStory('Unsent start sent three times while offline holds the reply once', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  server.answer = down
  await userEvent.type(box(canvasElement), REPLY)
  for (let i = 0; i < 3; i++) {
    await userEvent.type(box(canvasElement), '{Enter}')
    await c.findByText('Legan couldn’t start')
  }
  server.answer = started
  await userEvent.click(c.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.calls.at(-1)!.message).toBe(ASK + '\n\n' + REPLY))
})

const QUOTE = { label: 'Prices', text: 'Rice costs more.' }
const busyWithIt = () => Promise.reject(Object.assign(new Error('Legan is still working on this. Stop it or wait for it to finish, then try again.'), { code: 'session_busy', status: 409 }))
const upload = (name: string) => ({ fileId: 'file-' + name, name, size: 4, text: 'ok', lineCount: 1, truncated: false })

const waiting = 'Legan already has your first message. This chat shows it in a moment, and your reply goes back in the box.'
async function waitForFirst(canvasElement: HTMLElement) {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  const edited = Promise.withResolvers<never>()
  server.answer = () => edited.promise
  await userEvent.type(box(canvasElement), REPLY + '{Enter}')
  await waitFor(() => expect(server.calls).toHaveLength(2))
  await expect(server.calls[1]!.insteadOf).toEqual([server.calls[0]!.requestId])
  edited.reject(Object.assign(new Error('Legan already has this message. This chat shows it in a moment.'), { code: 'start_arrived', status: 409 }))
  await c.findByText(waiting)
  await expect(c.queryByText('Legan couldn’t start')).toBeNull()
  await expect(c.queryByRole('button', { name: 'Try again' })).toBeNull()
  await expect(c.getByRole('button', { name: 'Discard' })).toBeVisible()
}

export const UnsentStartStoppingEdit = unsentStory('Discard stays available while an edited start is stopping', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  await userEvent.type(box(canvasElement), 'Include the totals.{Enter}')
  await waitFor(() => expect(server.calls).toHaveLength(2))
  await userEvent.click(await c.findByRole('button', { name: 'Stop responding' }))
  await c.findByText('Stopping…', { selector: '.ses-status *' })
  await expect(c.getByRole('button', { name: 'Discard' })).toBeVisible()
})

export const UnsentStartStopped = unsentStory('Unsent start stopped while it was on its way says after a reload that Legan may have it', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  await userEvent.click(await c.findByRole('button', { name: 'Stop responding' }))
  await c.findByText('Stopping…', { selector: '.ses-status *' })
  reloadPage()
  await waitFor(() => expect(c.getByText('Legan may already have this', { selector: '.ses-callout *' })).toBeVisible())
  await expect(c.getByText('If so, it’s stopped as soon as it shows up.')).toBeVisible()
  await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(server.calls).toHaveLength(1)
})

export const UnsentStartWaitsForFirst = unsentStory('An edited start keeps the reply while waiting for the first message', undefined, ({ canvasElement }) => waitForFirst(canvasElement))

const editedBefore = () => Promise.reject(Object.assign(new Error('Legan already has this message. This chat shows it in a moment.'), { code: 'start_arrived', status: 409 }))

export const UnsentStartEditedElsewhere = unsentStory('A first message waits for the chat of its edited version', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await waitFor(() => expect(c.getByText(ASK, { selector: '.as-bubble *, .as-bubble' })).toBeVisible())
  await waitFor(() => expect(c.queryByText('Sending…', { selector: '.ses-status *' })).toBeNull())
  await expect(c.queryByText('Legan couldn’t start')).toBeNull()
  for (const name of ['Try again', 'Discard']) await expect(c.queryByRole('button', { name })).toBeNull()
}, editedBefore)

export const UnsentStartWaitUndone = unsentStory('Undo restores the reply and keeps waiting for the first message', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await waitForFirst(canvasElement)
  await userEvent.click(c.getByRole('button', { name: 'Discard' }))
  await waitFor(() => expect(getRoute().path).toBe('/work'))
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await c.findByText(waiting)
  await expect(c.queryByRole('button', { name: 'Try again' })).toBeNull()
  running(server.calls[0]!.requestId, ASK)
  await waitFor(() => expect(box(canvasElement)).toHaveValue(REPLY))
  await expect(server.calls).toHaveLength(2)
})

export const UnsentStartFirstArrived = unsentStory('An edited start waits for the original run and puts the reply above newer typing', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await waitForFirst(canvasElement)
  await userEvent.type(box(canvasElement), 'And the totals.')
  running(server.calls[0]!.requestId, ASK)
  await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
  await waitFor(() => expect(box(canvasElement)).toHaveValue(REPLY + '\n\nAnd the totals.'))
  await expect(c.queryByText(waiting)).toBeNull()
  await expect(server.calls).toHaveLength(2)
})

export const UnsentStartReplyPutBack = unsentStory('Unsent start that Legan already runs puts the later reply back in the box, above what is typed there', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  server.answer = busyWithIt
  followUp(ID, REPLY, { files: [upload('stock.csv')], sources: ['ADV-1'], quote: QUOTE })
  await c.findByText('Legan couldn’t start')
  await userEvent.type(box(canvasElement), 'And the totals.')
  running('req-story-unsent', ASK)
  await screen.findByText('Legan already had your first message. Your reply is back in the box.')
  const back = async () => {
    await waitFor(() => expect(box(canvasElement)).toHaveValue(REPLY + '\n\nAnd the totals.'))
    await waitFor(() => expect(c.getByText('stock.csv', { selector: '.as-sources *' })).toBeVisible())
    await expect(within(canvasElement.querySelector<HTMLElement>('.foot')!).getAllByText(/Rice costs more|Prices/)[0]).toBeVisible()
    for (const name of ['Try again', 'Discard']) await expect(c.queryByRole('button', { name })).toBeNull()
  }
  await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
  await back()

  reloadPage()
  update(s => ({ computer: { ...demoComputer(), ...s.computer, status: 'online' } }))
  running('req-story-unsent', ASK, 'done')
  await back()
  await expect(server.calls).toHaveLength(2)
  server.answer = started
  await userEvent.type(box(canvasElement), '{Enter}')
  await waitFor(() => expect(server.calls).toHaveLength(3))
  await expect(server.calls[2]!.message).toBe('> **Prices**\n> Rice costs more.\n\n' + REPLY + '\n\nAnd the totals.')
  await expect(server.calls[2]!.files).toEqual([{ fileId: 'file-stock.csv' }])
  await expect(server.calls[2]!.sources).toEqual(['ADV-1'])
  await waitFor(() => expect(box(canvasElement)).toHaveValue(''))
})

const heardLate = async (canvasElement: HTMLElement, stored: Record<string, string>) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  server.answer = busyWithIt
  followUp(ID, REPLY)
  await c.findByText('Legan couldn’t start')
  localStorage.setItem('legan.drafts.back', JSON.stringify([server.calls[1]!.requestId]))
  localStorage.setItem('legan.drafts.story', JSON.stringify({ composerDrafts: stored }))
  try {
    running('req-story-unsent', ASK)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    await waitFor(() => expect(c.queryByText('Legan couldn’t start')).toBeNull())
    await expect(box(canvasElement)).toHaveValue(stored['session:' + ID] ?? '')
  } finally {
    localStorage.removeItem('legan.drafts.back')
    localStorage.removeItem('legan.drafts.story')
  }
}

export const UnsentStartReplySentFromOtherTab = unsentStory('Unsent start whose reply another tab already put back and sent does not come back here', undefined, ({ canvasElement }) => heardLate(canvasElement, {}))

export const UnsentStartReplyEditedInOtherTab = unsentStory('Unsent start whose reply another tab already put back shows it as edited there', undefined, ({ canvasElement }) => heardLate(canvasElement, { ['session:' + ID]: REPLY + ' And the totals.' }))

export const UnsentStartReplyLeftToOtherTab = unsentStory('Unsent start with a reply another tab is sending is left alone, and gives way when it lands', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  server.answer = never
  followUp(ID, REPLY)
  await waitFor(() => expect(server.calls).toHaveLength(2))
  const finish = otherTab()
  reloadPage()
  document.dispatchEvent(new Event('visibilitychange'))
  running('req-story-unsent', ASK, 'done')
  await c.findByText('Sending in another tab…', { selector: '.ses-status *' })
  await new Promise(resolve => setTimeout(resolve, 1200))
  await expect(box(canvasElement)).toHaveValue('')
  for (const name of ['Try again', 'Discard']) await expect(c.queryByRole('button', { name })).toBeNull()
  update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === ID ? { ...x, runs: [...x.runs, { id: 'run-both', requestId: server.calls[1]!.requestId, state: 'running' as const, startedAt: now(), agent: 'claude' as const }] } : x)) }))
  finish()
  await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
  await new Promise(resolve => setTimeout(resolve, 1800))
  await expect(box(canvasElement)).toHaveValue('')
  await expect(c.queryByRole('button', { name: 'Try again' })).toBeNull()
  await expect(server.calls).toHaveLength(2)
})

export const UnsentStartReplyTooMuch = unsentStory('Unsent start leaves a reply in the box when both are more than one message can carry', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  const long = 'Shelf seven holds kettles. '.repeat(3704).trim()
  await userEvent.click(box(canvasElement))
  await userEvent.paste(long)
  await userEvent.keyboard('{Enter}')
  await screen.findByText('Your first message and this reply are too long to send as one. Shorten the reply.')
  await expect(box(canvasElement)).toHaveValue(long)
  const files = Array.from({ length: 51 }, (_, i) => ({ fileId: `file-${i}`, name: `stock-${i}.csv` }))
  await expect(followUp(ID, REPLY, { files })).toBe(false)
  await screen.findByText('One message can carry 50 files, and these two have 51. Remove some from the reply.')
  await expect(server.calls).toHaveLength(1)
  await userEvent.clear(box(canvasElement))
  server.answer = started
  await userEvent.type(box(canvasElement), REPLY + '{Enter}')
  await waitFor(() => expect(server.calls.at(-1)!.message).toBe(ASK + '\n\n' + REPLY))
})

export const UnsentStartRepeated = unsentStory('Unsent start sent again word for word goes once, as the same request', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await userEvent.type(await c.findByRole('textbox', { name: 'Reply' }), ASK + '{Enter}')
  await waitFor(() => expect(server.calls).toHaveLength(2))
  await expect(server.calls.map(call => [call.requestId, call.message])).toEqual([['req-story-unsent', ASK], ['req-story-unsent', ASK]])
})

function otherTab() {
  let done = () => {}
  const sending = new Promise<void>(resolve => { done = resolve })
  let held = true
  void sending.then(() => { held = false })
  scriptLocks({
    query: async () => ({ held: held ? [{ name: 'legan-start:' + ID, mode: 'shared' }] : [], pending: [] }),
    request: (async (_name: string, ...rest: unknown[]) => { await sending; return (rest.at(-1) as () => unknown)() }) as LockManager['request'],
  })
  return () => done()
}

export const UnsentStartInAnotherTab = unsentStory('Unsent start another tab is sending says so, and is Not sent only once that tab is done', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  const finish = otherTab()
  reloadPage()
  await c.findByText('Sending in another tab…', { selector: '.ses-status *' })
  await expect(row(canvasElement)).toHaveTextContent('Sending…')
  for (const name of ['Try again', 'Discard']) await expect(c.queryByRole('button', { name })).toBeNull()
  finish()
  await c.findByRole('button', { name: 'Try again' }, { timeout: 4000 })
  await expect(row(canvasElement)).toHaveTextContent('Not sent')
  await expect(server.calls).toHaveLength(1)
})

export const UnsentStartNoLocks = unsentStory('Unsent start in a browser with no locks can be tried again as the same request, and focus stays in the chat', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  const again = await c.findByRole('button', { name: 'Try again' })
  again.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(server.calls).toHaveLength(2))
  await expect(new Set(server.calls.map(call => call.requestId)).size).toBe(1)
  await waitFor(() => expect(c.getByRole('textbox', { name: 'Reply' })).toHaveFocus())
})

export const UnsentStartDiscardUndone = unsentStory('Unsent start comes back from Discard with Undo, as the same request', [{ fileId: 'file-1', name: 'stock.csv' }], async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await userEvent.click(await c.findByRole('button', { name: 'Discard' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(getRoute().path).toBe('/work/' + ID))
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  await userEvent.click(c.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.calls).toHaveLength(2))
  await expect(server.calls[1]).toEqual(server.calls[0])
})

export const UnsentStartNoRoom = unsentStory('Unsent start on a full device is sent, and says it would not survive a reload', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByRole('button', { name: 'Try again' })
  const { setItem } = Storage.prototype
  Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError') }
  try {
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(server.calls).toHaveLength(2))
    await screen.findByText('This device is out of space, so this message will be lost if you reload before it’s sent.', {}, { timeout: 3000 })
  } finally {
    Storage.prototype.setItem = setItem
  }
})

const ISSUE = 'ADV-77'
const CHAT = 'ses-story-on-issue'
const REQUEST = 'req-story-on-issue'
const COMMENT = 'Compare the hours with the budget.'
const NOT_READY = '“Studio Mac” is offline. Turn it on, then try again.'
const refuses = () => Promise.reject(Object.assign(new Error(NOT_READY), { code: 'machine_offline', status: 409 }))

const onIssue = (message: string | null, reply: typeof server.answer) => page('/issue/' + ISSUE, {
  setup: () => {
    const input = { requestId: REQUEST, sessionId: CHAT, issueId: ISSUE, documentId: null, projectId: null, title: 'Research hours', message, agent: 'claude', model: null, machineId: 'mach-story', sources: [] }
    update(s => ({
      agentSessions: s.agentSessions.filter(x => x.issue !== ISSUE),
      activity: { ...s.activity, [ISSUE]: [
        ...(message ? [{ id: 'act-story-ask', kind: 'comment', who: s.session.me, text: '@legan ' + message, at: now(), replies: [] } satisfies ActivityItem] : []),
        { id: 'act-story-start', kind: 'session', who: 'legan', session: CHAT, at: now() } satisfies ActivityItem,
      ] },
      pendingWork: { ...s.pendingWork, [CHAT]: { input, at: now(), error: 'waiting' } },
    }))
    void retryStart(CHAT)
  },
  beforeEach: () => {
    server = { calls: [], answer: reply }
    scriptLocks(null)
    scriptRuns({ start: (input: Input) => { server.calls.push(input); return server.answer() } } as unknown as Scripted)
    return () => { scriptRuns(null); scriptLocks(undefined) }
  },
})

const arrives = () => update(s => ({
  agentSessions: [{
    id: CHAT, issue: ISSUE, document: null, project: null, title: 'Research hours', creator: s.session.me, createdAt: now(), seenAt: now(), agent: 'claude', sessionId: null, plan: null, activities: [],
    runs: [{ id: 'run-story-unsent', requestId: REQUEST, state: 'running', startedAt: now(), claimedAt: now(), agent: 'claude' }],
  } satisfies AgentSession, ...s.agentSessions],
}))

const chats = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.iss-activity .ses-card, .iss-activity .ses-threaded')]
const oneChat = (root: HTMLElement) => waitFor(() => {
  const [chat, ...others] = chats(root)
  expect(chat, 'the start shows in the activity').toBeTruthy()
  expect(others, 'no second chat').toEqual([])
  return chat!
})

export const IssueStartRefused: Story = {
  ...onIssue(null, refuses),
  name: 'A start that was refused shows its reason on the issue, and Try again sends it once more',
  play: async ({ canvasElement }) => {
    const chat = await oneChat(canvasElement)
    const c = within(chat)
    await waitFor(() => expect(c.getByText(NOT_READY)).toBeVisible())
    await expect(c.getByText('Legan couldn’t start')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Discard' })).toBeVisible()
    server.answer = started
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(server.calls.map(call => call.requestId)).toEqual([REQUEST, REQUEST]))
    await waitFor(() => expect(c.queryByText(NOT_READY)).toBeNull())
    arrives()
    await waitFor(() => expect(getState().pendingWork?.[CHAT]).toBeUndefined())
    await expect(await oneChat(canvasElement)).toBe(chat)
  },
}

export const IssueStartRefusedStill: Story = { ...onIssue(null, refuses), name: 'A refused start on an issue, still' }

export const IssueStartArrives: Story = {
  ...onIssue(null, never),
  name: 'A start on its way becomes the running chat in the same card, and the focus stays',
  play: async ({ canvasElement }) => {
    const chat = await oneChat(canvasElement)
    await waitFor(() => expect(within(chat).getByText('is starting')).toBeVisible())
    const menu = within(chat).getByRole('button', { name: 'More for this chat' })
    menu.focus({ preventScroll: true })
    const place = () => {
      const before = chat.previousElementSibling ?? chat.parentElement!
      return Math.round(chat.getBoundingClientRect().top - before.getBoundingClientRect().top)
    }
    const top = place()
    arrives()
    await waitFor(() => expect(within(chat).getByText('is working')).toBeVisible())
    await expect(await oneChat(canvasElement), 'the card is the same one').toBe(chat)
    await expect(menu, 'the focus stays').toHaveFocus()
    await expect(place(), 'the card stays where it was in the activity').toBe(top)
  },
}

export const IssueCommentStartRefused: Story = {
  ...onIssue(COMMENT, refuses),
  name: 'A refused start stands under the comment that asked for it',
  play: async ({ canvasElement }) => {
    const chat = await oneChat(canvasElement)
    await expect(chat.closest('.iss-cm'), 'the chat is inside the comment').toHaveTextContent('@legan ' + COMMENT)
    await waitFor(() => expect(within(chat).getByText(NOT_READY)).toBeVisible())
    server.answer = started
    await userEvent.click(within(chat).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(server.calls.map(call => call.requestId)).toEqual([REQUEST, REQUEST]))
    await waitFor(() => expect(within(chat).queryByText(NOT_READY)).toBeNull())
  },
}

const ADDED = 'Only the hours of this year.'

export const IssueCommentStartReplied: Story = {
  ...onIssue(COMMENT, refuses),
  name: 'A reply under a refused start can be read there when the start is refused again',
  play: async ({ canvasElement }) => {
    const chat = await oneChat(canvasElement)
    await waitFor(() => expect(within(chat).getByText(NOT_READY)).toBeVisible())
    await expect(within(chat).queryByText(COMMENT), 'the thread does not repeat the comment above it').toBeNull()
    const reply = within(chat.closest<HTMLElement>('.iss-cm')!)
    await userEvent.type(reply.getByPlaceholderText('Leave a reply…'), ADDED)
    await userEvent.click(reply.getByRole('button', { name: 'Reply' }))
    await waitFor(() => expect(server.calls.map(call => call.message)).toEqual([COMMENT, COMMENT + '\n\n' + ADDED]))
    await waitFor(() => expect(within(chat).getByText(NOT_READY)).toBeVisible())
    await waitFor(() => expect(within(chat).getByText(ADDED, { exact: false })).toBeVisible())
    await expect(await oneChat(canvasElement)).toBe(chat)
  },
}

function reloadIssue() {
  const { activity } = getState()
  reloadPage()
  update(s => ({ activity, agentSessions: s.agentSessions.filter(x => x.issue !== ISSUE) }))
}

export const IssueStartAfterReload: Story = {
  ...onIssue(null, refuses),
  name: 'After a reload, a refused start still stands on the issue as not sent, and Discard takes it away',
  play: async ({ canvasElement }) => {
    await within(await oneChat(canvasElement)).findByText(NOT_READY)
    reloadIssue()
    await waitFor(() => expect(within(chats(canvasElement)[0]!).getByText('Not sent')).toBeVisible())
    const c = within(await oneChat(canvasElement))
    await expect(c.getByRole('button', { name: 'Try again' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(chats(canvasElement)).toEqual([]))
    await expect(getRoute().path).toBe('/issue/' + ISSUE)
  },
}

const memo = 'doc-run-1'
const deck = 'deck-run-1'
const pickedReply = { sources: ['ADV-84', memo], addedByHand: [memo] }

async function latePicks(canvasElement: HTMLElement, otherTab: boolean) {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  addServerDocuments()
  update(s => ({ computer: { ...demoComputer(), ...s.computer, status: 'online' } }))
  server.answer = busyWithIt
  followUp(ID, REPLY, otherTab ? {} : pickedReply)
  await c.findByText('Legan couldn’t start')
  const draft = replyDraftKey(ID)
  keepExtras(draft, { sources: [deck], addedByHand: [deck] })
  await userEvent.type(box(canvasElement), 'Check the deck.')
  const stored = { [draft]: REPLY, [extrasKey(draft)]: JSON.stringify(pickedReply) }
  const previous = localStorage.getItem('legan.drafts.back')
  const previousDraft = localStorage.getItem('legan.drafts.story')
  if (otherTab) {
    localStorage.setItem('legan.drafts.back', JSON.stringify([server.calls[1]!.requestId]))
    localStorage.setItem('legan.drafts.story', JSON.stringify({ composerDrafts: stored }))
  }
  try {
    running('req-story-unsent', ASK, 'done')
    await waitFor(() => expect(box(canvasElement)).toHaveValue(REPLY + '\n\nCheck the deck.'))
    const both = { sources: ['ADV-84', memo, deck], addedByHand: [memo, deck] }
    await expect(extrasOf(draft)).toMatchObject(both)
    server.answer = started
    await userEvent.type(box(canvasElement), '{Enter}')
    await waitFor(() => expect(server.calls[2]).toMatchObject(both))
  } finally {
    if (otherTab) {
      if (previous === null) localStorage.removeItem('legan.drafts.back')
      else localStorage.setItem('legan.drafts.back', previous)
      if (previousDraft === null) localStorage.removeItem('legan.drafts.story')
      else localStorage.setItem('legan.drafts.story', previousDraft)
    }
  }
}

export const UnsentStartLatePicks = unsentStory('Unsent start, a late reply returns its picks beside those in the box', undefined, ({ canvasElement }) => latePicks(canvasElement, false))

export const UnsentStartStoredPicks = unsentStory('Unsent start, a draft put back in another tab keeps both sets of picks', undefined, ({ canvasElement }) => latePicks(canvasElement, true))
