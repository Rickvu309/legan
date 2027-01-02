import type { WaitingText } from '../../../../shared/index.ts'
import { toast } from '../../design-system/index.ts'
import { ApiError, flushDrafts } from '../../lib/remote/index.ts'
import { getState, type AppState } from '../../lib/store.ts'
import { TOGETHER } from './joinChoices.ts'
import { extrasOf } from './keptExtras.ts'
import { putBackOnce, storedDraft } from './putBackOnce.ts'
import { backToBox, replyDraftKey } from './replies.ts'
import { hasRun } from './waitingLine.ts'

type Edit = { session: string; id: string; insteadOf: string[] }
type Read = (id: string) => Promise<WaitingText>

const KEY = 'legan.edits'
const AGAIN_MS = 5000
export const LEFT_OUT = 'What you quoted is no longer open to Legan, so it was left out.'

function kept(): [string, Edit][] {
  try {
    return Object.entries(JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, Edit>)
  } catch {
    return []
  }
}

const edits = new Map(kept())
const busy = new Set<string>()

const save = (): void => {
  try { sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(edits))) } catch {}
}

export function beginEdit(requestId: string, edit: Edit): void {
  busy.add(requestId)
  edits.set(requestId, edit)
  save()
}

export function forgetEdit(requestId: string): void {
  if (edits.delete(requestId)) save()
}

export function leaveEdit(requestId: string, read: Read): void {
  busy.delete(requestId)
  tendEdits(getState(), read)
}

export function putInBox(session: string, { text, sent, insteadOf }: Pick<WaitingText, 'text' | 'sent'> & { insteadOf: string[] }): void {
  const { pick, agent, model, machineId, issueId, documentId, projectId } = sent
  const original = { ...(pick && { pick }), ...(agent && { agent }), ...(model !== undefined && { model }), ...(machineId !== undefined && { machineId }), ...(issueId !== undefined && { issueId }), ...(documentId !== undefined && { documentId }), ...(projectId !== undefined && { projectId }) }
  const isOtherAi = backToBox(session, {
    text, quote: null,
    with: {
      quoted: (sent.quote ?? []).map(({ run, document }) => ({ ...(run && { runId: run }), ...(document && { documentId: document }) })),
      sources: sent.sources, addedByHand: sent.addedByHand, files: sent.files, insteadOf, original,
    },
  })
  if (isOtherAi) toast(TOGETHER)
}

export async function editWaiting(session: string, item: Pick<WaitingText, 'id' | 'requestId'>, read: Read, remove: Read, focus: () => void): Promise<void> {
  const { id, requestId } = item
  const message = await read(id).catch(() => null)
  if (!message || !['waiting', 'paused', 'refused'].includes(message.state)) {
    toast(message ? 'This message has changed. Check the chat before editing it.' : 'Legan couldn’t load the message. Try again.')
    return
  }
  forgetEdit(requestId)
  const before = getState().waitingTexts?.[requestId]?.insteadOf ?? []
  if (!extrasOf(replyDraftKey(session)).insteadOf?.includes(requestId)) putInBox(session, { ...message, insteadOf: [...before, requestId] })
  focus()
  if (!flushDrafts()) {
    toast('The browser couldn’t save this draft. The message is still in the chat.')
    return
  }
  const result = await remove(id).catch(() => null)
  if (!result) toast('Your draft is saved. Check the chat to see if the message still waits.')
  else if (result.state !== 'removed') toast('Your draft is saved. Check the chat before sending it again.')
  else if (message.withoutQuotes) toast(LEFT_OUT)
}

async function finish(requestId: string, { session, insteadOf }: Edit, back: WaitingText): Promise<void> {
  if (['read', 'started', 'unclear'].includes(back.state)) return forgetEdit(requestId)
  if (back.state !== 'removed') return
  const box = replyDraftKey(session)
  if (back.text || back.sent.files?.length) {
    await putBackOnce('edit:' + requestId, [], {
      put: () => {
        forgetEdit(requestId)
        putInBox(session, { ...back, insteadOf: [...insteadOf, requestId] })
        toast(`Your message was taken back. It is in the reply box now.${back.withoutQuotes ? ` ${LEFT_OUT}` : ''}`)
      },
      follow: () => {},
      stored: () => storedDraft(box) === (getState().composerDrafts?.[box] ?? null),
    })
  }
  forgetEdit(requestId)
}

async function ask(requestId: string, edit: Edit, read: Read): Promise<void> {
  busy.add(requestId)
  try {
    await finish(requestId, edit, await read(edit.id))
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) forgetEdit(requestId)
  }
  if (edits.has(requestId)) setTimeout(() => leaveEdit(requestId, read), AGAIN_MS)
  else busy.delete(requestId)
}

export function tendEdits(state: AppState, read: Read): void {
  if (!edits.size || !state.linesUp || (state.remote && state.remote.status !== 'live')) return
  for (const [requestId, edit] of edits) {
    const chat = state.agentSessions.find(({ id }) => id === edit.session)
    if (!chat || busy.has(requestId)) continue
    const item = chat.line?.find(one => one.requestId === requestId)
    if (hasRun(chat, requestId) || item?.state === 'unclear') forgetEdit(requestId)
    else if (!item) void ask(requestId, edit, read)
  }
}
