import type { AgentSession, WaitingAnswer, WaitingItem, WaitingText } from '../../../../shared/index.ts'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { getState, update, type AppState } from '../../lib/store.ts'

type Chat = Pick<AgentSession, 'id' | 'runs'> & { line?: WaitingItem[]; mine?: unknown }

export type KnownText = { session: string; text: string; files: string[]; id?: string; at: string; isNew?: boolean; insteadOf?: string[] }

export type Shown = WaitingItem & { isSending?: boolean }

const NONE: readonly WaitingItem[] = []

export const takesLine = (chat: Chat | null | undefined, state: AppState = getState()): boolean =>
  !!state.linesUp && !!chat && isOwnChat(chat, state) && !state.agentRuns?.find(run => run.id === latestRun(chat)?.id)?.work

const keepText = (requestId: string, next: (before: KnownText | undefined) => KnownText | undefined): void => update(s => {
  const { [requestId]: before, ...others } = s.waitingTexts ?? {}
  const text = next(before)
  return { waitingTexts: text ? { ...others, [requestId]: text } : others }
})

export const knowText = (requestId: string, text: KnownText): void => keepText(requestId, () => text)

export const nowWaits = (requestId: string, { id }: Pick<WaitingAnswer, 'id'>): void => keepText(requestId, before => before && { ...before, id, isNew: true })

export const fromServer = (session: string, { id, text, sent }: WaitingText, at: string): KnownText => ({ session, id, at, text, files: (sent.files ?? []).flatMap(({ name }) => name ?? []) })

export const setTaken = (requestId: string, isTaken: boolean): void => update(s => {
  const others = (s.takenBack ?? []).filter(id => id !== requestId)
  return { takenBack: isTaken ? [...others, requestId] : others }
})

const hasRun = (chat: Chat, requestId: string): boolean => chat.runs.some(run => run.requestId === requestId)

export function tendLine(state: AppState): void {
  const seen = Object.entries(state.waitingTexts ?? {}).filter(([requestId, { session, isNew }]) => {
    if (!isNew) return false
    const chat = state.agentSessions.find(({ id }) => id === session)
    return !!chat && (hasRun(chat, requestId) || !!chat.line?.some(item => item.requestId === requestId))
  })
  if (seen.length) update(s => ({ waitingTexts: { ...s.waitingTexts, ...Object.fromEntries(seen.map(([requestId, text]) => [requestId, { ...text, isNew: false }])) } }))
}

export function lineOf(chat: Chat, { waitingTexts = {}, takenBack = [] }: Pick<AppState, 'waitingTexts' | 'takenBack'>): Shown[] {
  const stored = (chat.line ?? NONE).filter(({ requestId }) => !takenBack.includes(requestId) && !hasRun(chat, requestId))
  const known = new Set((chat.line ?? NONE).map(({ requestId }) => requestId))
  const added = Object.entries(waitingTexts).flatMap(([requestId, { session, id, at, isNew }]): Shown[] =>
    isNew && id && session === chat.id && !known.has(requestId) && !takenBack.includes(requestId) && !hasRun(chat, requestId) ? [{ id, requestId, at, state: 'waiting' }] : [])
  return [...stored, ...added]
}

export function whyWaits(item: Shown, chat: Pick<Chat, 'runs'>, line: readonly Shown[]): { text: string; canSend: boolean } {
  if (item.isSending) return { text: 'Sending…', canSend: false }
  if (item.state === 'refused') return { text: `Not sent. ${item.says || 'Legan couldn’t start it.'}`, canSend: true }
  const run = latestRun(chat)
  if (run?.state === 'waiting_input') return { text: 'Waits until you answer.', canSend: false }
  if (item.state === 'paused') {
    const isBehind = line.slice(0, line.indexOf(item)).some(({ state }) => state === 'refused')
    return { text: isBehind ? 'Waits, because a message before it wasn’t sent.' : 'Waits, because you stopped Legan.', canSend: true }
  }
  if (isLive(run)) return { text: 'Waits until Legan is done.', canSend: false }
  const canSend = line.find(({ state }) => state === 'waiting') === item
  if (run?.state === 'lost') return { text: 'Waits, because the computer lost contact.', canSend }
  if (run?.state === 'failed') return { text: 'Waits, because the work before it failed.', canSend }
  if (run?.state === 'stopped') return { text: 'Waits, because the work before it stopped.', canSend }
  return { text: 'Starts in a moment.', canSend: false }
}

export const othersLine = (count: number): string => (count === 1 ? 'A message waits.' : `${count} messages wait.`)
