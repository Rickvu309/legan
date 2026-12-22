import type { AppState } from '../../lib/store.ts'

type Starts = NonNullable<AppState['pendingWork']>
type PendingStart = Starts[string]
type StartKey = 'pendingWork' | 'stoppedWork'
type StartState = Pick<AppState, StartKey>

const withEntry = (map: Starts | undefined, id: string, value: PendingStart | null | undefined): Starts => {
  const next = { ...map }
  if (value) next[id] = value
  else delete next[id]
  return next
}

export const setStart = (key: StartKey, id: string, fn: (start: PendingStart | undefined) => PendingStart | null | undefined) => (state: StartState): Partial<StartState> => ({ [key]: withEntry(state[key], id, fn(state[key]?.[id])) })

export const pendingOf = (state: StartState, id: string): PendingStart | null => state.pendingWork?.[id] ?? state.stoppedWork?.[id] ?? null

let starting: { pending: Starts | undefined; stopped: Starts | undefined; all: Starts } = { pending: undefined, stopped: undefined, all: {} }
export function pendingStarts(state: StartState): Starts {
  const { pendingWork: pending, stoppedWork: stopped } = state
  if (pending !== starting.pending || stopped !== starting.stopped) starting = { pending, stopped, all: { ...stopped, ...pending } }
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

export const clearStart = (id: string) => (state: StartState): Partial<StartState> => ({ pendingWork: withEntry(state.pendingWork, id, null), stoppedWork: withEntry(state.stoppedWork, id, null) })

export const restartStart = (id: string, at: string) => (state: StartState): Partial<StartState> => {
  const { stopping: _stopping, stoppedAt: _stoppedAt, ...stopped } = state.stoppedWork?.[id] ?? {}
  return state.stoppedWork?.[id] ? { pendingWork: withEntry(state.pendingWork, id, { ...stopped, at } as PendingStart), stoppedWork: withEntry(state.stoppedWork, id, null) } : {}
}
