import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentSession, Doc } from '../../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../../lib/store.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { api } from '../../../lib/remote/index.ts'
import { followUp, scriptSaves } from '../sessions.ts'
import { scriptDraftOwner } from '../putBackOnce.ts'
import { scriptLocks } from '../sendLock.ts'
import { replyDraftKey, scriptRuns } from '../replies.ts'
import { saveDraft } from '../drafts.ts'
import { keepExtras } from '../keptExtras.ts'
import { putBackFiles } from '../keptUploads.ts'
import { forgetProgress, scriptFiles } from '../../../lib/uploads/testing/keptUploads.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

export default {
  title: 'Pages/Unsent reply',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>
type Input = { requestId: string; message: string; files?: { fileId: string }[] }

const ID = 'ses-story-reply'
const DOC = 'doc-story-reply'
const ASK = 'Put the prices next to each item.'
const STOPPED = 'Not sent. You stopped it.'
const now = () => new Date().toISOString()

let server: { starts: Input[]; answers: { run: string; text: string; files?: { fileId: string }[] }[]; refusal: { status: number; code: string; message?: string }; stops: string[]; answer: () => Promise<unknown>; saves: (() => void)[]; uploads: (() => void)[]; refusing: boolean; stopFails: boolean }

type RunState = AgentSession['runs'][number]['state']

function openChat(issue: string | null = null, state: RunState = 'done') {
  update(s => ({
    session: { ...s.session, signedIn: true },
    computer: { ...demoComputer(), ...s.computer, status: 'online' as const },
    documents: [{ id: DOC, title: 'Stock note', team: null, owner: s.session.me, body: [{ id: 'b1', type: 'p', text: 'Shelf seven.' }] } as unknown as Doc, ...s.documents],
    agentSessions: [{
      id: ID, issue, document: DOC, documents: [DOC], project: null, title: 'Count the weekly stock', creator: s.session.me, createdAt: now(), seenAt: now(), agent: 'claude', sessionId: ID, plan: null,
      runs: [{ id: ID + '-r1', state, startedAt: now(), endedAt: now(), agent: 'claude', model: 'sonnet' }],
      activities: [{ id: ID + '-ask', runId: ID + '-r1', at: now(), type: 'prompt', body: 'Count the weekly stock.' }, { id: ID + '-end', runId: ID + '-r1', at: now(), ...(state === 'done' ? { type: 'response', body: 'Shelf seven is empty.' } : { type: 'elicitation', body: 'Which shelves should I count?' }) }],
    } satisfies AgentSession, ...s.agentSessions],
  }))
}

const replyStory = (name: string, play: Story['play'], to = '/work/' + ID, state: RunState = 'done'): Story => ({
  ...page('/work', { setup: () => { openChat(to.startsWith('/issue/') ? to.slice(7) : null, state); return to } }),
  name,
  beforeEach: () => {
    server = { starts: [], answers: [], refusal: { status: 409, code: 'not_waiting' }, stops: [], answer: async () => ({ id: ID + '-r2', state: 'queued' }), saves: [], uploads: [], refusing: false, stopFails: false }
    localStorage.removeItem('legan.drafts.sent')
    scriptDraftOwner('story')
    scriptLocks(null)
    scriptFiles(async fileId => fileId === 'file-prices.txt')
    scriptSaves(() => new Promise(resolve => { server.saves.push(() => resolve({ status: 'saved' })) }))
    scriptRuns({
      start: (input: Input) => { server.starts.push(input); return server.answer() },
      answer: async (run: string, { text, files }: { text: string; files?: { fileId: string }[] }) => { server.answers.push({ run, text, ...(files && { files }) }); throw Object.assign(new Error('This run is not waiting for an answer.'), server.refusal) },
      stop: async (id: string) => { server.stops.push(id); if (server.stopFails) throw new Error('down'); return { id, state: 'stopped' } },
    } as unknown as Scripted)
    const files = api().files
    const upload = files.upload
    files.upload = async (file: Blob) => {
      const { name: fileName } = file as File
      if (server.refusing) throw Object.assign(new Error('empty'), { code: 'file_empty', status: 400 })
      if (fileName === 'slow.txt') await new Promise<void>(resolve => { server.uploads.push(resolve) })
      return { id: 'file-' + fileName, name: fileName, size: file.size, text: { status: 'ok', lineCount: 1 } }
    }
    return () => { scriptRuns(null); scriptSaves(null); scriptFiles(null); scriptLocks(undefined); scriptDraftOwner(undefined); files.upload = upload }
  },
  play,
})

function reloadPage(state: RunState = 'done') {
  const { composerDrafts } = getState()
  forgetProgress()
  reset()
  update({ composerDrafts: { ...composerDrafts } })
  openChat(null, state)
}

const chat = (canvasElement: HTMLElement) => within(canvasElement.querySelector<HTMLElement>('.as-session')!)
const file = (name: string) => new File(['a,b'], name, { type: 'text/plain' })
const attach = async (canvasElement: HTMLElement, ...names: string[]) => userEvent.upload(chat(canvasElement).getByLabelText('Upload files'), names.map(file))
const chip = (canvasElement: HTMLElement, name: string) => [...canvasElement.querySelectorAll<HTMLElement>('.as-sources .reslink')].find(el => el.textContent.includes(name))
const chips = (canvasElement: HTMLElement) => canvasElement.querySelectorAll('.as-sources .reslink')
const box = async (canvasElement: HTMLElement) => within(canvasElement).findByRole('textbox', { name: 'Reply' })
const bubble = async (canvasElement: HTMLElement) => (await within(canvasElement).findByText(ASK, { selector: '.as-bubble, .as-bubble *' })).closest<HTMLElement>('.ses-prompt')!

export const UnsentReplyFilesKept = replyStory('Unsent reply keeps its files over a reload, and names the one that was not finished', async ({ canvasElement }) => {
  await userEvent.type(await box(canvasElement), ASK)
  await attach(canvasElement, 'stock.csv', 'slow.txt')
  await waitFor(() => expect(chip(canvasElement, 'slow.txt')).toHaveTextContent('Uploading'))
  await waitFor(() => expect(chip(canvasElement, 'stock.csv')).not.toHaveTextContent('Uploading'))

  reloadPage()
  await waitFor(() => expect(chip(canvasElement, 'slow.txt')).toHaveTextContent('Didn’t finish uploading. Attach it again.'))
  await expect(chip(canvasElement, 'stock.csv')).toBeVisible()
  await expect(await box(canvasElement)).toHaveValue(ASK)
  await userEvent.type(await box(canvasElement), '{Enter}')
  await waitFor(() => expect(chat(canvasElement).getByText('1 file couldn’t upload. Remove it to send.')).toBeVisible())
  await expect(getState().pendingReplies?.[ID]).toBeUndefined()

  await attach(canvasElement, 'slow.txt')
  await waitFor(() => expect(chip(canvasElement, 'slow.txt')).toHaveTextContent('Uploading'))
  await expect(chips(canvasElement)).toHaveLength(2)
  server.uploads.at(-1)!()
  await waitFor(() => expect(chip(canvasElement, 'slow.txt')).not.toHaveTextContent('Uploading'))
  await userEvent.type(await box(canvasElement), '{Enter}')
  await waitFor(() => expect(server.saves).toHaveLength(1))
  server.saves[0]!()
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await expect(server.starts[0]!.files).toEqual([{ fileId: 'file-stock.csv' }, { fileId: 'file-slow.txt' }])
  await waitFor(() => expect(chips(canvasElement)).toHaveLength(0))
})

export const UnsentReplyFileDeleted = replyStory('Unsent reply names a file deleted since, and keeps the text', async ({ canvasElement }) => {
  await userEvent.type(await box(canvasElement), ASK)
  await attach(canvasElement, 'stock.csv', 'prices.txt')
  await waitFor(() => expect(chips(canvasElement)).toHaveLength(2))
  await waitFor(() => expect(chip(canvasElement, 'prices.txt')).not.toHaveTextContent('Uploading'))
  reloadPage()
  await waitFor(() => expect(chip(canvasElement, 'prices.txt')).toHaveTextContent('No longer in Legan. Attach it again.'))
  await expect(chip(canvasElement, 'stock.csv')).not.toHaveTextContent('No longer in Legan')
  await expect(await box(canvasElement)).toHaveValue(ASK)
  await userEvent.click(within(chip(canvasElement, 'prices.txt')!).getByRole('button', { name: /^Remove/ }))
  await waitFor(() => expect(chips(canvasElement)).toHaveLength(1))
  await expect(await box(canvasElement)).toHaveValue(ASK)
})

export const UnsentReplySameNameTwice = replyStory('Unsent reply holds two finished files with the same name', async ({ canvasElement }) => {
  await attach(canvasElement, 'stock.csv')
  await waitFor(() => expect(chips(canvasElement)).toHaveLength(1))
  await attach(canvasElement, 'stock.csv')
  await waitFor(() => expect(chips(canvasElement)).toHaveLength(2))
})

async function sendWaiting(canvasElement: HTMLElement) {
  await userEvent.type(await box(canvasElement), ASK)
  await attach(canvasElement, 'stock.csv')
  await waitFor(() => expect(chip(canvasElement, 'stock.csv')).not.toHaveTextContent('Uploading'))
  await userEvent.type(await box(canvasElement), '{Enter}')
  await waitFor(() => expect(server.saves).toHaveLength(1))
  await within(canvasElement).findByText('Sending…', { selector: '.ses-status *' })
}

export const UnsentReplyStopped = replyStory('Unsent reply stopped while it waits never leaves, and keeps its text and file', async ({ canvasElement }) => {
  await sendWaiting(canvasElement)
  await userEvent.click(chat(canvasElement).getByRole('button', { name: 'Stop responding' }))
  const kept = await bubble(canvasElement)
  await waitFor(() => expect(within(kept).getByText(STOPPED)).toBeVisible())
  await expect(within(kept).getByText('stock.csv')).toBeVisible()
  server.saves[0]!()
  await new Promise(resolve => setTimeout(resolve, 50))
  await expect(server.starts).toHaveLength(0)

  reloadPage()
  const again = await bubble(canvasElement)
  await waitFor(() => expect(within(again).getByText(STOPPED)).toBeVisible())
  await userEvent.click(within(again).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.saves).toHaveLength(2))
  server.saves[1]!()
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await expect(server.starts[0]).toMatchObject({ message: ASK, files: [{ fileId: 'file-stock.csv' }], documentId: DOC })
})

export const UnsentReplyStoppedLate = replyStory('Unsent reply stopped after it left stops the run it started', async ({ canvasElement }) => {
  let arrive = () => {}
  server.answer = () => new Promise(resolve => { arrive = () => resolve({ id: ID + '-r2', state: 'queued' }) })
  await sendWaiting(canvasElement)
  server.saves[0]!()
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await userEvent.click(chat(canvasElement).getByRole('button', { name: 'Stop responding' }))
  await within(canvasElement).findByText('Stopping…', { selector: '.ses-status *' })
  await expect(server.stops).toHaveLength(0)
  arrive()
  await waitFor(() => expect(server.stops).toEqual([ID + '-r2']))
})

export const UnsentReplyInAnotherTab = replyStory('Unsent reply another tab is sending says so and offers no Discard, until that tab is done', async ({ canvasElement }) => {
  await sendWaiting(canvasElement)
  const { requestId } = getState().pendingReplies![ID]!
  let finish = () => {}
  const sending = new Promise<void>(resolve => { finish = resolve })
  let held = true
  void sending.then(() => { held = false })
  scriptLocks({
    query: async () => ({ held: held ? [{ name: 'legan-start:' + requestId, mode: 'shared' }] : [], pending: [] }),
    request: (async (_name: string, ...rest: unknown[]) => { await sending; return (rest.at(-1) as () => unknown)() }) as LockManager['request'],
  })
  reloadPage()
  await within(canvasElement).findByText('Sending in another tab…', { selector: '.ses-status *' })
  for (const name of ['Try again', 'Discard']) await expect(chat(canvasElement).queryByRole('button', { name })).toBeNull()
  await userEvent.click(chat(canvasElement).getByRole('button', { name: 'Stop responding' }))
  await screen.findByText('This message is being sent in another tab. Stop it there.')
  finish()
  await waitFor(() => expect(chat(canvasElement).getByRole('button', { name: 'Discard' })).toBeVisible(), { timeout: 4000 })
  await expect(server.starts).toHaveLength(0)
})

const QUOTE = { label: 'Stock note', text: 'Shelf seven is empty.' }
const lost = () => Promise.reject(Object.assign(new Error('Legan can’t be reached.'), { network: true }))
const quoteChip = (canvasElement: HTMLElement) => within(canvasElement).queryByRole('group', { name: 'Asking about' })

export const UnsentReplyQuoteLeaves = replyStory('Unsent reply sent with Try again takes its quote out of the box, also after a reload', async ({ canvasElement }) => {
  await box(canvasElement)
  server.answer = lost
  followUp(ID, ASK, { quote: QUOTE })
  await waitFor(() => expect(server.saves).toHaveLength(1))
  server.saves[0]!()
  const kept = (await within(canvasElement).findByRole('button', { name: 'Try again' })).closest<HTMLElement>('.ses-prompt')!
  await waitFor(() => expect(quoteChip(canvasElement)).toBeVisible())
  server.answer = async () => ({ id: ID + '-r2', state: 'queued' })
  await userEvent.click(await within(kept).findByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.saves).toHaveLength(2))
  server.saves[1]!()
  await waitFor(() => expect(server.starts).toHaveLength(2))
  await expect(server.starts[1]!.message).toContain('Shelf seven is empty.')
  await waitFor(() => expect(quoteChip(canvasElement)).toBeNull())
  reloadPage()
  await box(canvasElement)
  await expect(quoteChip(canvasElement)).toBeNull()
})

export const UnsentReplyStopLost = replyStory('Unsent reply stopped after it left, with its answer lost, says so and is stopped when it shows up, also after a reload', async ({ canvasElement }) => {
  let drop = () => {}
  server.answer = () => new Promise((_, reject) => { drop = () => reject(Object.assign(new Error('Legan can’t be reached.'), { network: true })) })
  await sendWaiting(canvasElement)
  server.saves[0]!()
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await userEvent.click(chat(canvasElement).getByRole('button', { name: 'Stop responding' }))
  await within(canvasElement).findByText('Stopping…', { selector: '.ses-status *' })
  drop()
  const kept = await bubble(canvasElement)
  await waitFor(() => expect(within(kept).getByText('Legan may already have this. If so, it’s stopped as soon as it shows up.')).toBeVisible())
  await expect(within(kept).queryByText(/Not sent/)).toBeNull()
  await expect(server.stops).toHaveLength(0)
  reloadPage()
  await waitFor(() => expect(within(canvasElement).getByText('Legan may already have this. If so, it’s stopped as soon as it shows up.')).toBeVisible())
  const { requestId } = server.starts[0]!
  update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === ID ? {
    ...x,
    runs: [...x.runs, { id: ID + '-r2', requestId, state: 'running' as const, startedAt: now(), agent: 'claude' as const }],
    activities: [...x.activities, { id: ID + '-r2-ask', requestId, runId: ID + '-r2', at: now(), type: 'prompt' as const, body: ASK }],
  } : x)) }))
  await waitFor(() => expect(server.stops).toEqual([ID + '-r2']))
  await expect(within(canvasElement).queryByText(/Legan may already have this/)).toBeNull()
})

export const UnsentReplyFailedTwins = replyStory('Unsent reply with two failed files of one name keeps the second when one is attached again', async ({ canvasElement }) => {
  await box(canvasElement)
  server.refusing = true
  await attach(canvasElement, 'stock.csv')
  await waitFor(() => expect(chips(canvasElement)).toHaveLength(1))
  await attach(canvasElement, 'twin.csv', 'twin.csv')
  await waitFor(() => expect(canvasElement.querySelectorAll('.as-sources .reslink')).toHaveLength(3))
  await waitFor(() => expect(chip(canvasElement, 'twin.csv')).toHaveTextContent('The file is empty.'))
  server.refusing = false
  await attach(canvasElement, 'twin.csv')
  await waitFor(() => expect([...chips(canvasElement)].filter(el => el.textContent.includes('twin.csv'))).toHaveLength(2))
  await expect([...chips(canvasElement)].filter(el => el.textContent.includes('twin.csv') && el.textContent.includes('The file is empty.'))).toHaveLength(1)
})

async function stopThenArrive(canvasElement: HTMLElement, between: (requestId: string) => void) {
  let drop = () => {}
  server.answer = () => new Promise((_, reject) => { drop = () => reject(Object.assign(new Error('Legan can’t be reached.'), { network: true })) })
  await sendWaiting(canvasElement)
  server.saves[0]!()
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await userEvent.click(chat(canvasElement).getByRole('button', { name: 'Stop responding' }))
  drop()
  await within(canvasElement).findByText('Legan may already have this. If so, it’s stopped as soon as it shows up.')
  const { requestId } = server.starts[0]!
  between(requestId)
  update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === ID ? { ...x, runs: [...x.runs, { id: ID + '-r2', requestId, state: 'running' as const, startedAt: now(), agent: 'claude' as const }] } : x)) }))
  await waitFor(() => expect(within(canvasElement).queryByText(/Legan may already have this/)).toBeNull())
}

export const UnsentReplyAgainFromOtherTab = replyStory('Unsent reply stopped here and sent again from another tab keeps running', async ({ canvasElement }) => {
  await stopThenArrive(canvasElement, requestId => localStorage.setItem('legan.drafts.sent', JSON.stringify([requestId])))
  await expect(server.stops).toEqual([])
  await waitFor(() => expect(getState().composerDrafts[`session:${ID}:stop:unsent`]).toBeUndefined())
})

export const UnsentReplySeenByOtherTab = replyStory('Unsent reply stopped here is still stopped when another tab only saw its run', async ({ canvasElement }) => {
  await stopThenArrive(canvasElement, () => localStorage.setItem('legan.drafts.story', JSON.stringify({ composerDrafts: {} })))
  localStorage.removeItem('legan.drafts.story')
  await waitFor(() => expect(server.stops).toEqual([ID + '-r2']))
})

export const UnsentReplyStopFails = replyStory('Unsent reply whose stop fails is still owed its stop, and gets it once back online', async ({ canvasElement }) => {
  server.stopFails = true
  await stopThenArrive(canvasElement, () => {})
  await waitFor(() => expect(server.stops).toHaveLength(1))
  await waitFor(() => expect(getState().composerDrafts[`session:${ID}:stop:unsent`]).toContain(server.starts[0]!.requestId))
  server.stopFails = false
  window.dispatchEvent(new Event('online'))
  await waitFor(() => expect(server.stops).toHaveLength(2))
  await waitFor(() => expect(getState().composerDrafts[`session:${ID}:stop:unsent`]).toBeUndefined())
})

const keepReply = () => {
  const draft = replyDraftKey(ID)
  saveDraft(draft, ASK)
  keepExtras(draft, { sources: [DOC], quote: { label: 'Shelves', text: 'Shelf seven.' } })
  putBackFiles(draft, [{ fileId: 'file-stock.csv', name: 'stock.csv', size: 4, text: 'ok', lineCount: 1, truncated: false }])
}
const itemBox = async (canvasElement: HTMLElement) => waitFor(() => {
  const found = [...canvasElement.querySelectorAll<HTMLTextAreaElement>('.ses-reply-box textarea')].find(el => el.value === ASK)
  if (!found) throw new Error('no reply box holds the text')
  return found
})

export const UnsentReplyOnItemStill = replyStory('Unsent reply on the work item shows what is kept with it, still', async ({ canvasElement }) => {
  await within(canvasElement).findAllByText('Shelf seven is empty.')
  keepReply()
  ;(await itemBox(canvasElement)).scrollIntoView({ block: 'center' })
}, '/issue/ADV-1')

export const UnsentReplyOnItem = replyStory('Unsent reply sent from the work item takes its file, source and quote along', async ({ canvasElement }) => {
  await within(canvasElement).findAllByText('Shelf seven is empty.')
  keepReply()
  const field = await itemBox(canvasElement)
  const reply = within(field.closest<HTMLElement>('.ses-reply-box')!)
  for (const name of ['stock.csv', 'Stock note', 'Shelves']) await waitFor(() => expect(reply.getByText(name)).toBeVisible())
  await userEvent.click(reply.getByRole('button', { name: 'Reply' }))
  await waitFor(() => expect(server.saves.length).toBeGreaterThan(0))
  server.saves.forEach(save => save())
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await expect(server.starts[0]).toMatchObject({ files: [{ fileId: 'file-stock.csv' }], message: '> **Shelves**\n> Shelf seven.\n\n' + ASK })
  await waitFor(() => expect(reply.queryByText('stock.csv')).toBeNull())
}, '/issue/ADV-1')

const WAS_STOPPED = 'Not sent. This work was stopped, so Legan didn’t start it again.'
const NOT_WAITING = 'Not sent. Legan is no longer waiting for this answer.'
const setRuns = (state: RunState, more: { id: string; state: RunState }[] = []) => update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === ID ? {
  ...x,
  runs: [{ ...x.runs[0]!, state }, ...more.map(run => ({ ...run, startedAt: now(), agent: 'claude' as const }))],
} : x)) }))

const askedStory = (name: string, play: Story['play']) => replyStory(name, play, undefined, 'waiting_input')

async function answerRefused(canvasElement: HTMLElement) {
  await userEvent.type(await box(canvasElement), ASK)
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(server.saves).toHaveLength(1))
  server.saves[0]!()
  await waitFor(() => expect(server.answers).toEqual([{ run: ID + '-r1', text: ASK }]))
  return bubble(canvasElement)
}

const says = async (canvasElement: HTMLElement, words: string) => {
  const kept = within(await bubble(canvasElement))
  await waitFor(() => expect(kept.getByText(words)).toBeVisible())
  return kept
}
const refusedWith = async (canvasElement: HTMLElement, words: string) => {
  const kept = await says(canvasElement, words)
  await expect(kept.queryByRole('button', { name: 'Try again' })).toBeNull()
  await expect(kept.getByRole('button', { name: 'Discard' })).toBeVisible()
  return kept.getByRole('button', { name: 'Send as new message' })
}
const savedBy = async (count: number) => {
  await waitFor(() => expect(server.saves).toHaveLength(count))
  server.saves[count - 1]!()
}

const withFile = async (canvasElement: HTMLElement) => {
  await attach(canvasElement, 'stock.csv')
  await waitFor(() => expect(chip(canvasElement, 'stock.csv')).not.toHaveTextContent('Uploading'))
  await userEvent.type(await box(canvasElement), ASK + '{Enter}')
  await savedBy(1)
  await waitFor(() => expect(server.answers).toEqual([{ run: ID + '-r1', text: ASK, files: [{ fileId: 'file-stock.csv' }] }]))
  const kept = await bubble(canvasElement)
  await waitFor(() => expect(within(kept).getByText('stock.csv')).toBeVisible())
  await expect(chips(canvasElement)).toHaveLength(0)
}

export const ReplyWithFileRefused = askedStory('Reply with a file that comes too late is sent as a new message with its file', async ({ canvasElement }) => {
  await withFile(canvasElement)
  await userEvent.click(await refusedWith(canvasElement, NOT_WAITING))
  await savedBy(2)
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await expect(server.starts[0]).toMatchObject({ message: ASK, files: [{ fileId: 'file-stock.csv' }] })
})

const TEXT_ONLY = 'A build can’t read files with an answer. Write the answer as text.'

export const ReplyTakesTextOnly = askedStory('Reply with a file where only text can be sent says why, and goes back into the box with its file', async ({ canvasElement }) => {
  server.refusal = { status: 422, code: 'build_takes_no_files', message: TEXT_ONLY }
  await withFile(canvasElement)
  await says(canvasElement, `Not sent. ${TEXT_ONLY}`)
  reloadPage('waiting_input')
  const kept = await says(canvasElement, 'Not sent. Only text can be sent here. Remove what you added, then send it again.')
  await userEvent.click(kept.getByRole('button', { name: 'Edit reply' }))
  await waitFor(() => expect(chip(canvasElement, 'stock.csv')).toBeVisible())
  await expect(await box(canvasElement)).toHaveValue(ASK)
  await expect(server.answers).toHaveLength(1)
})

export const ReplyAfterStop = askedStory('Reply that comes after a stop says so, and its words are sent as a new message', async ({ canvasElement }) => {
  await answerRefused(canvasElement)
  setRuns('stopped')
  await refusedWith(canvasElement, WAS_STOPPED)
  const { requestId } = getState().pendingReplies![ID]!

  reloadPage('stopped')
  server.answer = lost
  await userEvent.click(await refusedWith(canvasElement, WAS_STOPPED))
  await savedBy(2)
  await says(canvasElement, 'Not sent. You’re offline.')
  await expect(server.starts[0]).toMatchObject({ message: ASK, documentId: DOC })
  await expect(server.starts[0]!.requestId).not.toBe(requestId)

  reloadPage('stopped')
  server.answer = async () => ({ id: ID + '-r2', state: 'queued' })
  const kept = await says(canvasElement, 'Not sent.')
  await userEvent.click(kept.getByRole('button', { name: 'Try again' }))
  await savedBy(3)
  await waitFor(() => expect(server.starts).toHaveLength(2))
  await expect(server.starts[1]).toEqual(server.starts[0])
  await expect(server.answers).toHaveLength(1)
  await waitFor(() => expect(getState().composerDrafts[`session:${ID}:unsent`]).toBeUndefined())
})

export const ReplyOnOldPage = askedStory('Reply from a page that is out of date is sent as a new message, not as the same answer', async ({ canvasElement }) => {
  await answerRefused(canvasElement)
  server.answer = lost
  await userEvent.click(await refusedWith(canvasElement, NOT_WAITING))
  await savedBy(2)
  await says(canvasElement, 'Not sent. You’re offline.')

  reloadPage('waiting_input')
  server.answer = async () => ({ id: ID + '-r2', state: 'queued' })
  await userEvent.click((await says(canvasElement, 'Not sent.')).getByRole('button', { name: 'Try again' }))
  await savedBy(3)
  await waitFor(() => expect(server.starts).toHaveLength(2))
  await expect(server.starts[1]).toMatchObject({ message: ASK, documentId: DOC })
  await expect(server.answers).toHaveLength(1)
})

export const ReplyAnsweredElsewhere = askedStory('Reply to a question answered elsewhere never says that the work was stopped, and keeps its words while Legan works', async ({ canvasElement }) => {
  await answerRefused(canvasElement)
  setRuns('waiting_input', [{ id: ID + '-r2', state: 'running' }])
  await userEvent.click(await refusedWith(canvasElement, NOT_WAITING))
  await screen.findByText('Legan is still working. Send this once it’s done.')
  await expect(server.starts).toHaveLength(0)
  setRuns('waiting_input', [{ id: ID + '-r2', state: 'done' }])
  await userEvent.click(await refusedWith(canvasElement, NOT_WAITING))
  await savedBy(2)
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await expect(server.starts[0]!.message).toBe(ASK)
})

export const ReplyMeetsNewQuestion = askedStory('Reply to an old question is put back into the box when Legan asks something new, also after a reload', async ({ canvasElement }) => {
  await answerRefused(canvasElement)
  const asksAgain = () => setRuns('stopped', [{ id: ID + '-r2', state: 'waiting_input' }])
  asksAgain()
  const edit = async () => {
    const kept = await says(canvasElement, NOT_WAITING)
    for (const name of ['Try again', 'Send as new message']) await expect(kept.queryByRole('button', { name })).toBeNull()
    return kept.getByRole('button', { name: 'Edit reply' })
  }
  await edit()
  reloadPage('stopped')
  asksAgain()
  const button = await edit()
  await userEvent.type(await box(canvasElement), 'Only this week.')
  await userEvent.click(button)
  const field = await box(canvasElement)
  await waitFor(() => expect(field).toHaveValue(ASK + '\n\nOnly this week.'))
  await expect(field).toHaveFocus()
  await expect(within(canvasElement).queryByRole('button', { name: 'Edit reply' })).toBeNull()
  await expect([server.starts.length, server.answers.length, server.saves.length]).toEqual([0, 1, 1])
})

export const ReplyAfterStopStill = askedStory('Reply that comes after a stop, still', async ({ canvasElement }) => {
  await answerRefused(canvasElement)
  setRuns('stopped')
  await refusedWith(canvasElement, WAS_STOPPED)
})
export const ReplyAfterStopStillDark: Story = { ...ReplyAfterStopStill, name: 'Reply that comes after a stop, still, dark', globals: { theme: 'dark' } }

export const ReplyOnOldPageStill = askedStory('Reply from a page that is out of date, still', async ({ canvasElement }) => {
  await answerRefused(canvasElement)
  await refusedWith(canvasElement, NOT_WAITING)
})

export const ReplyNeedsReloadStill = askedStory('Reply refused because this page is out of date keeps its words, still', async ({ canvasElement }) => {
  server.refusal = { status: 409, code: 'page_outdated', message: 'Reload this page to go on with this work.' }
  await answerRefused(canvasElement)
  const kept = within(await bubble(canvasElement))
  await waitFor(() => expect(kept.getByText(/^Not sent\./)).toBeVisible())
  await expect(kept.getByRole('button', { name: 'Try again' })).toBeVisible()
})

export const ReplyMeetsNewQuestionStill = askedStory('Reply to an old question while Legan asks something new, still', async ({ canvasElement }) => {
  await answerRefused(canvasElement)
  setRuns('stopped', [{ id: ID + '-r2', state: 'waiting_input' }])
  update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === ID ? { ...x, activities: [...x.activities, { id: ID + '-r2-end', runId: ID + '-r2', at: now(), type: 'elicitation' as const, body: 'Should I leave out the empty shelves?' }] } : x)) }))
  await says(canvasElement, NOT_WAITING)
})

const NEWER_WORK = 'Not sent. Newer work has started.'
const LONG_FILE = 'Weekly-stock-count-for-the-warehouse-with-every-supplier-and-price.csv'
const LONG_ASK = 'Put the prices next to each item, keep the names of the suppliers as they are in https://example.com/warehouse/north/shelves/seven/items-with-prices-and-suppliers, and leave out what nobody ordered this month.'
const newerWork = () => update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === ID ? {
  ...x,
  runs: [{ ...x.runs[0]!, state: 'waiting_input' as const }, { id: ID + '-r2', state: 'done' as const, startedAt: now(), endedAt: now(), agent: 'claude' as const, model: 'sonnet' }],
  activities: [...x.activities.filter(a => a.runId === ID + '-r1'), { id: ID + '-r2-ask', runId: ID + '-r2', at: now(), type: 'prompt' as const, body: 'Count shelf nine too.' }, { id: ID + '-r2-end', runId: ID + '-r2', at: now(), type: 'response' as const, body: 'Shelf nine is full.' }],
} : x)) }))

async function answerPassed(canvasElement: HTMLElement, text: string, name: string) {
  const draft = replyDraftKey(ID)
  await box(canvasElement)
  saveDraft(draft, text)
  keepExtras(draft, { quote: { label: 'Shelves', text: 'Shelf seven.' } })
  putBackFiles(draft, [{ fileId: 'file-stock.csv', name, size: 4, text: 'ok', lineCount: 1, truncated: false }])
  await waitFor(() => expect(chip(canvasElement, name)).toBeVisible())
  server.refusal = { status: 503, code: 'unavailable' }
  await userEvent.type(await box(canvasElement), '{Enter}')
  await savedBy(1)
  const kept = within(await bubbleOf(canvasElement, text))
  await kept.findByText('Not sent. Legan had a problem. Try again.')
  server.refusal = { status: 409, code: 'run_superseded' }
  newerWork()
  await userEvent.click(kept.getByRole('button', { name: 'Try again' }))
  await savedBy(2)
  await waitFor(() => expect(server.answers).toHaveLength(2))
  return offersNewMessage(canvasElement, text)
}
async function offersNewMessage(canvasElement: HTMLElement, text: string) {
  const kept = within(await bubbleOf(canvasElement, text))
  await waitFor(() => expect(kept.getByText(NEWER_WORK)).toBeVisible())
  await expect(kept.queryByRole('button', { name: 'Try again' })).toBeNull()
  await expect(kept.getByRole('button', { name: 'Discard' })).toBeVisible()
  return kept.getByRole('button', { name: 'Send as new message' })
}

export const ReplyPassedByNewerWork = askedStory('Reply to a question that newer work has passed says so, also after a reload, and is sent once as a new message with its quote and file', async ({ canvasElement }) => {
  await answerPassed(canvasElement, ASK, 'stock.csv')
  const { requestId } = getState().pendingReplies![ID]!
  reloadPage('waiting_input')
  newerWork()
  await userEvent.dblClick(await offersNewMessage(canvasElement, ASK))
  await savedBy(3)
  await waitFor(() => expect(server.starts).toHaveLength(1))
  await expect(server.starts[0]).toMatchObject({ message: '> **Shelves**\n> Shelf seven.\n\n' + ASK, files: [{ fileId: 'file-stock.csv' }] })
  await expect(server.starts[0]!.requestId).not.toBe(requestId)
  await expect([server.answers.length, server.saves.length]).toEqual([2, 3])
  await waitFor(() => expect(Object.keys(getState().composerDrafts).filter(key => key.startsWith(`session:${ID}`))).toEqual([]))
})

export const ReplyPassedByNewerWorkStill = askedStory('Reply to a question that newer work has passed, long, still', async ({ canvasElement }) => {
  (await answerPassed(canvasElement, LONG_ASK, LONG_FILE)).scrollIntoView({ block: 'center' })
})
export const ReplyPassedByNewerWorkStillDark: Story = { ...ReplyPassedByNewerWorkStill, name: 'Reply to a question that newer work has passed, long, still, dark', globals: { theme: 'dark' } }

const NEXT = 'Leave out shelf nine.'
const bubbleOf = async (canvasElement: HTMLElement, text: string) => (await within(canvasElement).findByText(text, { selector: '.as-bubble, .as-bubble *' })).closest<HTMLElement>('.ses-prompt')!
const unsentWords = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll<HTMLElement>('.ses-prompt')].filter(el => within(el).queryByRole('button', { name: 'Discard' })).map(el => el.querySelector('.as-bubble')!.textContent.trim())

async function twoUnsent(canvasElement: HTMLElement) {
  server.answer = lost
  for (const [n, text] of [ASK, NEXT].entries()) {
    await userEvent.type(await box(canvasElement), text)
    await userEvent.keyboard('{Enter}')
    await savedBy(n + 1)
    await within(await bubbleOf(canvasElement, text)).findByText('Not sent. You’re offline.')
  }
  await waitFor(() => expect(unsentWords(canvasElement)).toEqual([ASK, NEXT]))
}

export const TwoRepliesNotSent = replyStory('Replies that weren’t sent all stay in the order they were written, and each is sent again or discarded alone', async ({ canvasElement }) => {
  await twoUnsent(canvasElement)
  const [first, second] = server.starts
  reloadPage()
  await waitFor(() => expect(unsentWords(canvasElement)).toEqual([ASK, NEXT]))

  await userEvent.click(within(await bubbleOf(canvasElement, ASK)).getByRole('button', { name: 'Try again' }))
  await savedBy(3)
  await within(await bubbleOf(canvasElement, ASK)).findByText('Not sent. You’re offline.')
  await waitFor(() => expect(unsentWords(canvasElement)).toEqual([ASK, NEXT]))
  await expect(server.starts[2]!.requestId).toBe(first!.requestId)

  server.answer = async () => ({ id: ID + '-r2', state: 'queued' })
  await userEvent.click(within(await bubbleOf(canvasElement, NEXT)).getByRole('button', { name: 'Try again' }))
  await savedBy(4)
  await waitFor(() => expect(server.starts).toHaveLength(4))
  await expect(server.starts[3]!.requestId).toBe(second!.requestId)
  await waitFor(() => expect(unsentWords(canvasElement)).toEqual([ASK]))

  reloadPage()
  await waitFor(() => expect(unsentWords(canvasElement)).toEqual([ASK]))
  await userEvent.click(within(await bubbleOf(canvasElement, ASK)).getByRole('button', { name: 'Discard' }))
  await waitFor(() => expect(unsentWords(canvasElement)).toEqual([]))
  await expect(Object.keys(getState().composerDrafts).filter(key => key.startsWith(`session:${ID}`))).toEqual([])
  await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(unsentWords(canvasElement)).toEqual([ASK]))
  await expect(server.starts).toHaveLength(4)
})

export const TwoRepliesNotSentStill = replyStory('Replies that weren’t sent all stay, still', async ({ canvasElement }) => { await twoUnsent(canvasElement) })
export const TwoRepliesNotSentStillDark: Story = { ...TwoRepliesNotSentStill, name: 'Replies that weren’t sent all stay, still, dark', globals: { theme: 'dark' } }
