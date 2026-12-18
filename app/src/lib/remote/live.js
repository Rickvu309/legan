import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { isLive, latestRun } from '../agent/agentSession.js'
import { remoteMode } from '../mode.js'
import { useStore } from '../store.js'
import { followRun } from './follow.js'
import { liveView } from './liveView.js'

const NOTHING = Object.freeze({ runId: null, events: Object.freeze([]) })
const ignore = () => {}

export function createLive({ api, follow = followRun, page = globalThis.document, hosted = remoteMode() }) {
  const entries = new Map()
  const watchers = new Map()
  let visible = page?.visibilityState !== 'hidden'

  const tell = runId => { for (const fn of watchers.get(runId) ?? []) fn() }

  function publish(entry, events) {
    if (events.length === entry.snap.events.length) return
    entry.snap = { runId: entry.runId, events }
    tell(entry.runId)
  }

  function steer(entry) {
    if (!entry.synced || !visible) return entry.follower.hold()
    entry.follower.resume()
    entry.follower.update(entry.record)
  }

  const onVisibility = () => {
    visible = page.visibilityState !== 'hidden'
    for (const entry of entries.values()) steer(entry)
  }

  function entryOf(runId) {
    let entry = entries.get(runId)
    if (entry) return entry
    entry = { runId, refs: 0, record: null, synced: false, snap: { runId, events: NOTHING.events } }
    entry.follower = follow({ api, runId, onEvents: events => publish(entry, events) })
    entry.follower.hold()
    if (!entries.size) {
      visible = page?.visibilityState !== 'hidden'
      page?.addEventListener?.('visibilitychange', onVisibility)
    }
    entries.set(runId, entry)
    tell(runId)
    return entry
  }

  return {
    hosted,
    open(runId) {
      const entry = entryOf(runId)
      entry.refs += 1
      return () => {
        entry.refs -= 1
        if (entry.refs > 0 || entries.get(runId) !== entry) return
        entry.follower.stop()
        entries.delete(runId)
        tell(runId)
        if (!entries.size) page?.removeEventListener?.('visibilitychange', onVisibility)
      }
    },
    observe(runId, record, synced) {
      const entry = entries.get(runId)
      if (!entry) return
      entry.record = record
      entry.synced = synced
      steer(entry)
    },
    subscribe(runId, fn) {
      if (!runId) return ignore
      if (!watchers.has(runId)) watchers.set(runId, new Set())
      const set = watchers.get(runId)
      set.add(fn)
      return () => {
        set.delete(fn)
        if (!set.size) watchers.delete(runId)
      }
    },
    snapshot: runId => entries.get(runId)?.snap ?? NOTHING,
    followers: () => entries.size,
  }
}

let source = null
export const liveSource = make => (source ??= make())
export const scriptLive = options => { source = createLive({ hosted: true, ...options }) }

export function useLive(live, session) {
  const run = session ? latestRun(session) : null
  const record = useStore(s => (live.hosted && isLive(run) ? s.agentRuns?.find(r => r.id === run.id) ?? null : null))
  const synced = useStore(s => s.remote?.status === 'live')
  const runId = isLive(record) ? record.id : null
  const subscribe = useCallback(fn => live.subscribe(runId, fn), [live, runId])
  const snap = useSyncExternalStore(subscribe, () => live.snapshot(runId))
  useEffect(() => (runId ? live.open(runId) : undefined), [live, runId])
  useEffect(() => { if (runId) live.observe(runId, record, synced) }, [live, runId, record, synced])
  return useMemo(() => liveView(session, snap), [session, snap])
}
