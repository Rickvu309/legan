import { useMemo, useSyncExternalStore } from 'react'
import type { Doc } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { REVIEWED_PREFIX, markedIds, stepCount, overflowKeys, parseReviewed, reviewedKey, runEntries, runSpan } from './runChanges.ts'
import { useServerVersions, useVersionContent } from './serverVersions.ts'
import { contentOf } from './versionHistory.ts'

type Listener = () => void

type ReviewRequest = { n: number | null | undefined }

const listeners = new Set<Listener>()
const notify = () => { for (const fn of listeners) fn() }
const memory = new Map<string, number>()

function readReviewed(documentId: string): number {
  let stored = 0
  try {
    stored = parseReviewed(localStorage.getItem(reviewedKey(documentId)))
  } catch {}
  return Math.max(stored, memory.get(documentId) ?? 0)
}

function subscribe(fn: Listener) {
  listeners.add(fn)
  const onStorage = (e: StorageEvent) => { if (e.key == null || e.key.startsWith(REVIEWED_PREFIX)) fn() }
  addEventListener('storage', onStorage)
  return () => {
    listeners.delete(fn)
    removeEventListener('storage', onStorage)
  }
}

export function markReviewed(documentId: string, n: number): void {
  if (readReviewed(documentId) >= n) return
  try {
    const key = reviewedKey(documentId)
    for (const old of overflowKeys(Object.keys(localStorage), key)) localStorage.removeItem(old)
    localStorage.setItem(key, String(n))
  } catch {
    memory.set(documentId, n)
  }
  notify()
}

const useReviewed = (documentId: string | null | undefined): number => useSyncExternalStore(subscribe, () => (documentId ? readReviewed(documentId) : 0))

const kindOf = (doc: Pick<Doc, 'kind'> | null | undefined) => (doc?.kind === 'deck' ? 'deck' : 'document')

export function useRunChanges(doc: Pick<Doc, 'id' | 'kind' | 'slides' | 'body'> | null | undefined, n: number | null = null, { skipReviewed = false, onPage = true }: { skipReviewed?: boolean; onPage?: boolean } = {}) {
  const versions = useServerVersions(doc?.id)
  const span = useMemo(() => runSpan(versions, n), [versions, n])
  const kind = kindOf(doc)
  const live = onPage && !!span?.current
  const keptLive = onPage && !!span?.kept
  const done = useReviewed(doc?.id)
  const reviewed = !!span && done >= span.after.n
  const wanted = span && !(skipReviewed && reviewed) ? span : null
  const before = useVersionContent(doc?.id, wanted?.before ?? undefined)
  const after = useVersionContent(doc?.id, wanted && !live ? wanted.after : undefined)
  const shown = live || keptLive ? (kind === 'deck' ? doc?.slides : doc?.body) : null
  const ready = !!wanted?.before && before.status === 'ready' && (live || after.status === 'ready')
  const failed = before.status === 'error' ? before : after.status === 'error' ? after : null
  const entries = useMemo(() => {
    if (!ready) return null
    return runEntries(kind, keptLive ? shown ?? [] : contentOf(kind, before.version), live ? shown ?? [] : contentOf(kind, after.version))
  }, [ready, kind, before.version, after.version, live, keptLive, shown])
  const count = entries ? stepCount(entries) : null
  const marked = useMemo(() => markedIds(entries), [entries])
  return {
    span,
    kind,
    created: !!span && !span.before,
    entries,
    count,
    marked,
    beforeContent: ready ? contentOf(kind, before.version) : null,
    afterContent: ready && !live ? contentOf(kind, after.version) : null,
    failed,
    reviewed,
    next: (versions[0]?.n ?? 0) + 1,
  }
}

export function useRunChangeCount(documentId: string | null | undefined, n: number | null | undefined): number | null {
  const doc = useStore(s => (n == null ? undefined : s.documents.find(d => d.id === documentId)))
  return useRunChanges(doc, n, { onPage: false }).count
}

const requests = new Map<string | null | undefined, ReviewRequest>()
const requestListeners = new Set<Listener>()

const REQUEST_TTL = 5000

export function requestReview(documentId: string, n: number | null | undefined): void {
  const asked = { n }
  requests.set(documentId, asked)
  for (const fn of requestListeners) fn()
  setTimeout(() => { if (requests.get(documentId) === asked) requests.delete(documentId) }, REQUEST_TTL)
}

const subscribeRequests = (fn: Listener) => {
  requestListeners.add(fn)
  return () => requestListeners.delete(fn)
}

export function useReviewRequest(documentId: string | null | undefined): [ReviewRequest | null, () => void] {
  const asked = useSyncExternalStore(subscribeRequests, () => (documentId ? requests.get(documentId) ?? null : null))
  const take = () => { if (requests.get(documentId) === asked) requests.delete(documentId) }
  return [asked, take]
}
