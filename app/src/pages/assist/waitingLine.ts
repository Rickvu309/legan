import type { AgentSession, WaitingAnswer, WaitingItem, WaitingText } from '../../../../shared/index.ts'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { getState, update, type AppState } from '../../lib/store.ts'
import { insideTurn } from './messagesNow.ts'
import type { Reason } from './threadVoice.ts'

type Chat = Pick<AgentSession, 'id' | 'runs'> & { activities?: AgentSession['activities']; line?: WaitingItem[]; mine?: unknown }

export type KnownText = { session: string; text?: string; files: string[]; id?: string; at: string; isNew?: boolean; insteadOf?: string[]; refused?: string; inside?: Pick<WaitingItem, 'state' | 'run' | 'notNow'> }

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

export const forgetText = (requestId: string): void => keepText(requestId, () => undefined)

export const nowWaits = (requestId: string, { id, state, run, notNow }: WaitingAnswer): void => keepText(requestId, before => before && { ...before, id, isNew: true, ...((state === 'handed' || notNow) && { inside: { state: state === 'handed' ? state : 'waiting', ...(run && { run }), ...(notNow && { notNow }) } }) })

export const readText = (session: string, item: Shown, { id, text, sent }: WaitingText): void => keepText(item.requestId, before => ({
  session, id, at: item.at, text, files: (sent.files ?? []).flatMap(({ name }) => name ?? []),
  ...(before?.insteadOf && { insteadOf: before.insteadOf }), ...(item.state === 'refused' && { refused: item.reason ?? '' }),
}))

export const setTaken = (requestId: string, isTaken: boolean): void => update(s => {
  const others = (s.takenBack ?? []).filter(id => id !== requestId)
  return { takenBack: isTaken ? [...others, requestId] : others }
})

export const hasRun = (chat: Chat, requestId: string): boolean => chat.runs.some(run => run.requestId === requestId) || !!chat.activities?.some(one => one.inside && one.requestId === requestId)

const refusedFor = ({ state, reason = '' }: Pick<WaitingItem, 'state' | 'reason'>): string | undefined => (state === 'refused' ? reason : undefined)

function tended(text: KnownText, requestId: string, chat: Chat | undefined): KnownText | null {
  if (!chat || hasRun(chat, requestId)) return null
  const item = chat.line?.find(one => one.requestId === requestId)
  if (!item) return text.id && !text.isNew ? null : text
  const refused = refusedFor(item)
  if (!text.isNew && text.refused === refused) return text
  const { text: words, refused: _refused, inside: _inside, ...others } = text
  const isStale = refused !== undefined && text.refused !== refused
  return { ...others, isNew: false, files: isStale ? [] : text.files, ...(!isStale && words !== undefined && { text: words }), ...(refused !== undefined && { refused }) }
}

export function tendLine(state: AppState): void {
  const before = Object.entries(state.waitingTexts ?? {})
  const after = before.map(([requestId, text]) => [requestId, tended(text, requestId, state.agentSessions.find(({ id }) => id === text.session))] as const)
  if (after.every(([, text], i) => text === before[i]![1])) return
  update({ waitingTexts: Object.fromEntries(after.flatMap(([requestId, text]) => (text ? [[requestId, text]] : []))) })
}

export function lineOf(chat: Chat, { waitingTexts = {}, takenBack = [] }: Pick<AppState, 'waitingTexts' | 'takenBack'>): Shown[] {
  const stored = (chat.line ?? NONE).filter(({ requestId }) => !takenBack.includes(requestId) && !hasRun(chat, requestId))
  const known = new Set((chat.line ?? NONE).map(({ requestId }) => requestId))
  const added = Object.entries(waitingTexts).flatMap(([requestId, { session, id, at, isNew, inside }]): Shown[] =>
    isNew && id && session === chat.id && !known.has(requestId) && !takenBack.includes(requestId) && !hasRun(chat, requestId) ? [{ id, requestId, at, state: 'waiting', ...inside }] : [])
  return [...stored, ...added]
}

const startsAfter = ({ interrupted, moving, reason }: AgentSession['runs'][number]): boolean =>
  reason === 'withdrawn' || (!interrupted && moving?.state !== 'refused' && reason !== 'source_closed')

export function whyWaits(item: Shown, chat: Pick<Chat, 'runs'>, line: readonly Shown[]): { text: string; canSend: boolean } {
  if (item.isSending) return { text: 'Sending…', canSend: false }
  if (item.state === 'refused') return { text: `Not sent. ${item.says || 'Legan couldn’t start it.'}`, canSend: true }
  const run = latestRun(chat)
  if (run?.state === 'waiting_input') return { text: 'Waits until you answer.', canSend: false }
  if (item.state === 'paused') {
    if (item.reason === 'away') return { text: 'Waits, because Legan was away for a while. Send it if you still want it.', canSend: true }
    const isBehind = line.slice(0, line.indexOf(item)).some(({ state }) => state === 'refused')
    return { text: isBehind ? 'Waits, because a message before it wasn’t sent.' : 'Waits, because you stopped Legan.', canSend: true }
  }
  if (isLive(run)) return { text: 'Waits until Legan is done.', canSend: false }
  const canSend = line.find(({ state }) => state === 'waiting') === item
  if (run?.state === 'lost') return { text: 'Waits, because the computer lost contact.', canSend }
  if (run?.state === 'failed') return { text: 'Waits, because the work before it failed.', canSend }
  if (run?.state === 'stopped' && !startsAfter(run)) return { text: 'Waits, because the work before it stopped.', canSend }
  return { text: 'Starts in a moment.', canSend: false }
}

export const othersLine = (count: number): string => (count === 1 ? 'A message waits.' : `${count} messages wait.`)

const aloud = (text: string, count: number): string => (count === 1 ? text.replace(/^Waits/, 'Your message waits') : text.replace(/^Waits/, 'Your messages wait').replace('before it', 'before them').replace('Send it if you still want it', 'Send them if you still want them'))

export function lineAloud(chat: Pick<Chat, 'runs'>, line: readonly Shown[]): Reason[] {
  const refused = line.filter(({ state }) => state === 'refused')
  const waiting = line.filter(item => item.state !== 'refused' && !item.isSending && !insideTurn(item, chat, false))
  const [first] = waiting
  const text = first && whyWaits(first, chat, line).text
  const count = waiting.filter(item => whyWaits(item, chat, line).text === text).length
  return [
    ...refused.map(({ requestId, reason, says }) => ({ key: `${requestId}\nrefused\n${reason}`, text: `A message wasn’t sent. ${says ?? ''}`.trim() })),
    ...(text?.startsWith('Waits') && !refused.length ? [{ key: `${latestRun(chat)?.id}\n${text}`, text: aloud(text, count) }] : []),
  ]
}
