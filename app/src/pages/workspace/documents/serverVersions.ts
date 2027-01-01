import { useEffect, useMemo, useState } from 'react'
import type { Block, DeckVersion, Doc, DocRevision, DocumentVersion } from '../../../../../shared/index.ts'
import { api, ApiError, flushDocument, newRequestId, remote } from '../../../lib/remote/index.ts'
import { available } from '../../../lib/available.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { versionsOf } from './deckSlides.ts'
import type { AnySlide } from './anySlide.ts'
import { fetchSlides } from './paintedDeck.ts'
import { versionKey, versionsFor } from './versionHistory.ts'

type VersionContent = { n: number; body: Block[]; slides: AnySlide[] }

type Wanted = Pick<DocumentVersion, 'n' | 'at' | 'rev'>

type Loading =
  | { status: 'idle' | 'loading'; version: null; error: null }
  | { status: 'ready'; version: VersionContent; error: null }
  | { status: 'error'; version: null; error: unknown }

export function useServerVersions(documentId: string | null | undefined): DocumentVersion[] {
  const records = useStore(s => s.documentVersions)
  return useMemo(() => versionsFor(records, documentId), [records, documentId])
}

const cache = new Map<string, Promise<VersionContent>>()

function localVersion(documentId: string | null | undefined, n: number): Promise<VersionContent> {
  const doc = getState().documents.find(d => d.id === documentId)
  const kept: readonly (DeckVersion | DocRevision)[] = doc?.kind === 'deck' ? versionsOf(doc) : doc?.revisions ?? []
  const saved: { body?: Block[]; slides?: AnySlide[] } | undefined = kept.find(r => r.n === n)
  if (!saved) return Promise.reject(Object.assign(new Error(`Version ${n} isn’t saved on this device.`), { code: 'missing' }))
  return Promise.resolve({ n, body: saved.body ?? [], slides: saved.slides ?? [] })
}

async function paintedVersion(documentId: string, n: number): Promise<VersionContent> {
  try {
    return { n, body: [], slides: (await fetchSlides(documentId, { version: n })).slides }
  } catch (error) {
    const stored = await api().documents.version(documentId, n).catch(() => null) as VersionContent | null
    if (!stored?.slides?.length) throw error
    return stored
  }
}

function load(documentId: string | null | undefined, v: Wanted): Promise<VersionContent> {
  const key = versionKey(documentId, v)
  if (!cache.has(key)) {
    const painted = getState().documents.find(d => d.id === documentId)?.design
    const pending = painted ? paintedVersion(documentId!, v.n) : available('localDocuments') ? localVersion(documentId, v.n) : api().documents.version(documentId as string, v.n) as Promise<VersionContent>
    cache.set(key, pending)
    pending.catch(() => cache.delete(key))
  }
  return cache.get(key)!
}

export function useVersionContent(documentId: string | null | undefined, v: Wanted | null | undefined): Loading & { retry: () => void } {
  const key = v ? versionKey(documentId, v) : null
  const [state, setState] = useState<Loading & { key: string | null }>({ key: null, status: 'idle', version: null, error: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!v) return undefined
    let live = true
    setState(s => (s.key === key && s.status === 'ready' ? s : { key, status: 'loading', version: null, error: null }))
    load(documentId, v).then(
      version => { if (live) setState({ key, status: 'ready', version, error: null }) },
      (error: unknown) => { if (live) setState({ key, status: 'error', version: null, error }) },
    )
    return () => { live = false }
  }, [key, attempt]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return { status: 'idle', version: null, error: null, retry: () => {} }
  const current: Loading = state.key === key ? state : { status: 'loading', version: null, error: null }
  return { status: current.status, version: current.version, error: current.error, retry: () => setAttempt(n => n + 1) } as Loading & { retry: () => void }
}

const RESTORE_WAIT_MS = 10_000

export async function waitForRestoreSave<T>(save: () => Promise<T> | null, signal?: AbortSignal): Promise<T | null> {
  signal?.throwIfAborted()
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: (() => void) | undefined
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The latest edits aren’t saved yet. Try again.')), RESTORE_WAIT_MS)
    cancel = () => reject(signal?.reason)
    signal?.addEventListener('abort', cancel, { once: true })
  })
  try {
    const result = await Promise.race([save(), stopped])
    signal?.throwIfAborted()
    return result
  } finally {
    clearTimeout(timer)
    if (cancel) signal?.removeEventListener('abort', cancel)
  }
}

export async function restoreServerVersion(
  doc: Pick<Doc, 'id' | 'title'>, { n, rev }: Pick<DocumentVersion, 'n' | 'rev'>,
  { keepTitle, signal }: { keepTitle?: true; signal?: AbortSignal | undefined } = {},
) {
  const saved = await waitForRestoreSave(() => flushDocument(doc.id, { until: 'stored' }), signal)
  if (saved?.status === 'conflict') throw ApiError.editsKept(doc, saved.version?.n)
  signal?.throwIfAborted()
  const result = await api().documents.restore(doc.id, n, { requestId: newRequestId('restore'), rev: rev ?? undefined, keepTitle })
  const arrived = remote()?.reached('documents', doc.id, result['rev'] as number)
  if (arrived) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([arrived, new Promise(resolve => { timer = setTimeout(resolve, RESTORE_WAIT_MS) })])
    } finally {
      clearTimeout(timer)
    }
  }
  return result
}
