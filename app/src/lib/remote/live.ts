import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { isLive, latestRun } from '../agent/agentSession.js'
import { remoteMode } from '../mode.js'
import { useStore } from '../store.js'
import { followRun } from './follow.ts'
import type { FollowApi, FollowedRun, FollowOptions, Follower, RunEvent } from './follow.ts'
import { liveView } from './liveView.ts'
import type { LiveSession, LiveSnapshot } from './liveView.ts'

export interface LiveRunRecord extends FollowedRun {
  id: string
  state?: string
}

export type LiveFollower = Pick<Follower, 'hold' | 'resume' | 'update' | 'stop'>

export interface LivePage {
  visibilityState: DocumentVisibilityState
  addEventListener?: (type: 'visibilitychange', listener: () => void) => void
  removeEventListener?: (type: 'visibilitychange', listener: () => void) => void
}

export interface LiveOptions {
  api: FollowApi
  follow?: (options: FollowOptions) => LiveFollower
  page?: LivePage | undefined
  hosted?: boolean
}

interface Entry {
  runId: string
  refs: number
  record: LiveRunRecord | null
  synced: boolean
  snap: LiveSnapshot
  follower: LiveFollower
}

export interface Live {
  hosted: boolean
  open(runId: string): () => void
  observe(runId: string, record: LiveRunRecord | null, synced: boolean): void
  subscribe(runId: string | null, fn: () => void): () => void
  snapshot(runId: string | null): LiveSnapshot
  followers(): number
}

const NOTHING: LiveSnapshot = Object.freeze({ runId: null, events: Object.freeze([]) })
const ignore = () => {}

export function createLive({ api, follow = followRun, page = globalThis.document, hosted = remoteMode() }: LiveOptions): Live {
  const entries = new Map<string | null, Entry>()
  const watchers = new Map<string, Set<() => void>>()
  let visible = page?.visibilityState !== 'hidden'

  const tell = (runId: string) => { for (const fn of watchers.get(runId) ?? []) fn() }

  function publish(entry: Entry, events: RunEvent[]) {
    if (events.length === entry.snap.events.length) return
    entry.snap = { runId: entry.runId, events }
    tell(entry.runId)
  }

  function steer(entry: Entry): void {
    if (!entry.synced || !visible) return entry.follower.hold()
    entry.follower.resume()
    entry.follower.update(entry.record)
  }

  const onVisibility = () => {
    visible = page?.visibilityState !== 'hidden'
    for (const entry of entries.values()) steer(entry)
  }

  function entryOf(runId: string): Entry {
    const known = entries.get(runId)
    if (known) return known
    const entry: Entry = {
      runId,
      refs: 0,
      record: null,
      synced: false,
      snap: { runId, events: NOTHING.events },
      follower: follow({ api, runId, onEvents: events => publish(entry, events) }),
    }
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
      const set = watchers.get(runId) ?? new Set()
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

let source: Live | null = null
export const liveSource = (make: () => Live): Live => (source ??= make())
export const scriptLive = (options: LiveOptions): void => { source = createLive({ hosted: true, ...options }) }

interface LiveStoreState {
  agentRuns?: LiveRunRecord[]
  remote?: { status?: string }
}

export function useLive<S extends LiveSession | null | undefined>(live: Live, session: S): S {
  const run = session ? latestRun(session) : null
  const record: LiveRunRecord | null = useStore((s: LiveStoreState) => (live.hosted && isLive(run) ? s.agentRuns?.find(r => r.id === run.id) ?? null : null))
  const synced: boolean = useStore((s: LiveStoreState) => s.remote?.status === 'live')
  const runId = record && isLive(record) ? record.id : null
  const subscribe = useCallback((fn: () => void) => live.subscribe(runId, fn), [live, runId])
  const snap = useSyncExternalStore(subscribe, () => live.snapshot(runId))
  useEffect(() => (runId ? live.open(runId) : undefined), [live, runId])
  useEffect(() => { if (runId) live.observe(runId, record, synced) }, [live, runId, record, synced])
  return useMemo(() => liveView(session, snap), [session, snap])
}
