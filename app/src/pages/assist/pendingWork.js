const withEntry = (map, id, value) => {
  const next = { ...map }
  if (value) next[id] = value
  else delete next[id]
  return next
}

export const setStart = (key, id, fn) => state => ({ [key]: withEntry(state[key], id, fn(state[key]?.[id])) })

export const pendingOf = (state, id) => state.pendingWork?.[id] ?? state.stoppedWork?.[id] ?? null

let starting = { pending: undefined, stopped: undefined, all: {} }
export function pendingStarts(state) {
  const { pendingWork: pending, stoppedWork: stopped } = state
  if (pending !== starting.pending || stopped !== starting.stopped) starting = { pending, stopped, all: { ...stopped, ...pending } }
  return starting.all
}

export const stopStart = id => state => {
  const pending = state.pendingWork?.[id]
  if (!pending) return {}
  return { pendingWork: withEntry(state.pendingWork, id, null), stoppedWork: withEntry(state.stoppedWork, id, { ...pending, error: null, stopping: true }) }
}

export const stoppedStart = (id, at) => state => {
  const stopped = state.stoppedWork?.[id]
  if (!stopped) return {}
  return { stoppedWork: withEntry(state.stoppedWork, id, { ...stopped, stopping: false, stoppedAt: at }) }
}

export const unstopStart = (id, pending) => state => ({ pendingWork: withEntry(state.pendingWork, id, pending), stoppedWork: withEntry(state.stoppedWork, id, null) })

export const clearStart = id => state => ({ pendingWork: withEntry(state.pendingWork, id, null), stoppedWork: withEntry(state.stoppedWork, id, null) })
