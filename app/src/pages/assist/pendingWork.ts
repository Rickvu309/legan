import type { AgentId } from '../../../../shared/index.ts'
import type { DraftKey } from './drafts.ts'
import type { AppState } from '../../lib/store.ts'

type Starts = NonNullable<AppState['pendingWork']>
type PendingStart = Starts[string]
type Tried = { requestId: string; added: unknown; moved?: { agent: AgentId; model: string | null } }
export type Start = PendingStart & { unsent?: true; waitingForFirst?: true; elsewhere?: true; tried?: Tried[] | undefined }
type StartKey = 'pendingWork' | 'stoppedWork'
type StartState = Pick<AppState, StartKey> & Partial<Pick<AppState, 'composerDrafts'>>
type Kept = Record<string, Start>

const withEntry = (map: Starts | undefined, id: string, value: PendingStart | null | undefined): Starts => {
  const next = { ...map }
  if (value) next[id] = value
  else delete next[id]
  return next
}

const KEPT = 'start:'
export const startKey = (id: string): DraftKey => `${KEPT}${id}`
export const keptStart = (input: unknown, at: string, tried?: Tried[], waitingForFirst?: true, stopping?: boolean): string => JSON.stringify({ input, at, tried, waitingForFirst, stopping })

function keptBefore(saved: string): Start | null {
  try {
    const { input, at, tried, waitingForFirst, stopping } = JSON.parse(saved)
    if (typeof input?.requestId !== 'string' || typeof input.sessionId !== 'string' || typeof at !== 'string') return null
    const history = Array.isArray(tried) ? { tried } : {}
    return waitingForFirst === true && history.tried?.length ? { input, at, ...history, waitingForFirst: true, ...(stopping === true && { stopping: true }) } : { input, at, ...history, unsent: true }
  } catch {
    return null
  }
}

let elsewhere: ReadonlySet<string> = new Set()
export const elsewhereNow = (): ReadonlySet<string> => elsewhere
export function setElsewhere(id: string, busy: boolean): void {
  const next = new Set(elsewhere)
  if (busy) next.add(id)
  else next.delete(id)
  elsewhere = next
}

let keeping: { drafts: Record<string, string> | undefined; saved: [string, string][]; busy: ReadonlySet<string>; starts: Kept } = { drafts: undefined, saved: [], busy: elsewhere, starts: {} }
export function keptStarts({ composerDrafts: drafts }: Partial<Pick<AppState, 'composerDrafts'>>): Kept {
  if (drafts === keeping.drafts && elsewhere === keeping.busy) return keeping.starts
  const saved = Object.entries(drafts ?? {}).filter(([key]) => key.startsWith(KEPT))
  const same = elsewhere === keeping.busy && saved.length === keeping.saved.length && saved.every(([key, text], i) => key === keeping.saved[i]![0] && text === keeping.saved[i]![1])
  const starts = same ? keeping.starts : Object.fromEntries(saved.flatMap(([key, text]) => { const start = keptBefore(text); const id = key.slice(KEPT.length); return start ? [[id, elsewhere.has(id) ? { ...start, elsewhere: true as const } : start]] : [] }))
  keeping = { drafts, saved, busy: elsewhere, starts }
  return starts
}

const withoutKept = (state: StartState, id: string): Partial<StartState> => {
  if (!(startKey(id) in (state.composerDrafts ?? {}))) return {}
  const { [startKey(id)]: _sent, ...composerDrafts } = state.composerDrafts!
  return { composerDrafts }
}
export const forgetKept = (id: string) => (state: StartState): Partial<StartState> => withoutKept(state, id)

export const setStart = (key: StartKey, id: string, fn: (start: PendingStart | undefined) => PendingStart | null | undefined) => (state: StartState): Partial<StartState> => ({ [key]: withEntry(state[key], id, fn(state[key]?.[id])) })

export const pendingOf = (state: StartState, id: string): Start | null => state.pendingWork?.[id] ?? state.stoppedWork?.[id] ?? keptStarts(state)[id] ?? null

let starting: { pending: Starts | undefined; stopped: Starts | undefined; kept: Kept; all: Kept } = { pending: undefined, stopped: undefined, kept: {}, all: {} }
export function pendingStarts(state: StartState): Kept {
  const { pendingWork: pending, stoppedWork: stopped } = state
  const kept = keptStarts(state)
  if (pending !== starting.pending || stopped !== starting.stopped || kept !== starting.kept) starting = { pending, stopped, kept, all: { ...kept, ...stopped, ...pending } }
  return starting.all
}

export const stopStart = (id: string) => (state: StartState): Partial<StartState> => {
  const pending = state.pendingWork?.[id]
  if (!pending) return {}
  return { pendingWork: withEntry(state.pendingWork, id, null), stoppedWork: withEntry(state.stoppedWork, id, { ...pending, error: null, stopping: true }) }
}

export const stoppedStart = (id: string, at: string) => (state: StartState): Partial<StartState> => {
  const stopped = state.stoppedWork?.[id]
  if (!stopped) return {}
  return { stoppedWork: withEntry(state.stoppedWork, id, { ...stopped, stopping: false, stoppedAt: at }) }
}

export const unstopStart = (id: string, pending: PendingStart | null | undefined) => (state: StartState): Partial<StartState> => ({ pendingWork: withEntry(state.pendingWork, id, pending), stoppedWork: withEntry(state.stoppedWork, id, null) })

export const clearStart = (id: string) => (state: StartState): Partial<StartState> => ({ pendingWork: withEntry(state.pendingWork, id, null), stoppedWork: withEntry(state.stoppedWork, id, null), ...withoutKept(state, id) })

export const restartStart = (id: string, at: string) => (state: StartState): Partial<StartState> => {
  const { stopping: _stopping, stoppedAt: _stoppedAt, ...stopped } = state.stoppedWork?.[id] ?? {}
  return state.stoppedWork?.[id] ? { pendingWork: withEntry(state.pendingWork, id, { ...stopped, at } as PendingStart), stoppedWork: withEntry(state.stoppedWork, id, null) } : {}
}

export type NewIds = ReadonlyMap<string, string | null>

function movedInput(input: unknown, ids: NewIds): unknown {
  const { issueId, sources, addedByHand, ...rest } = input as { issueId?: string | null; sources?: string[]; addedByHand?: string[] }
  if (issueId && ids.get(issueId) === null) return null
  const move = (id: string) => ids.has(id) ? ids.get(id) ?? [] : id
  return { ...rest, ...(issueId !== undefined && { issueId: ids.get(issueId ?? '') ?? issueId }), ...(sources && { sources: sources.flatMap(move) }), ...(addedByHand?.some(id => ids.get(id) !== null) && { addedByHand: addedByHand.flatMap(move) }) }
}

export const movedStarts = (ids: NewIds) => (state: StartState): Partial<StartState> => {
  const moved = (starts: Starts | undefined): Starts => Object.fromEntries(Object.entries(starts ?? {}).flatMap(([id, start]) => {
    const input = movedInput(start.input ?? {}, ids)
    return input ? [[id, { ...start, input }]] : []
  }))
  const composerDrafts = { ...state.composerDrafts }
  for (const [id, { input, at, tried, waitingForFirst, stopping }] of Object.entries(keptStarts(state))) {
    const next = movedInput(input, ids)
    if (next) composerDrafts[startKey(id)] = keptStart(next, at!, tried, waitingForFirst, stopping)
    else delete composerDrafts[startKey(id)]
  }
  return { pendingWork: moved(state.pendingWork), stoppedWork: moved(state.stoppedWork), composerDrafts }
}
