import { useEffect, useMemo, useState } from 'react'
import { api, newRequestId, remote } from '../../../lib/remote/index.ts'
import { available } from '../../../lib/available.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { versionsOf } from './deckSlides.js'
import { versionKey, versionsFor } from './versionHistory.js'

export function useServerVersions(documentId) {
  const records = useStore(s => s.documentVersions)
  return useMemo(() => versionsFor(records, documentId), [records, documentId])
}

const cache = new Map()

function localVersion(documentId, n) {
  const doc = getState().documents.find(d => d.id === documentId)
  const saved = (doc?.kind === 'deck' ? versionsOf(doc) : doc?.revisions ?? []).find(r => r.n === n)
  if (!saved) return Promise.reject(Object.assign(new Error(`Version ${n} isn’t saved on this device.`), { code: 'missing' }))
  return Promise.resolve({ n, body: saved.body ?? [], slides: saved.slides ?? [] })
}

function load(documentId, v) {
  const key = versionKey(documentId, v)
  if (!cache.has(key)) {
    const pending = available('localDocuments') ? localVersion(documentId, v.n) : api().documents.version(documentId, v.n)
    cache.set(key, pending)
    pending.catch(() => cache.delete(key))
  }
  return cache.get(key)
}

export function useVersionContent(documentId, v) {
  const key = v ? versionKey(documentId, v) : null
  const [state, setState] = useState({ key: null, status: 'idle', version: null, error: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!v) return undefined
    let live = true
    setState(s => (s.key === key && s.status === 'ready' ? s : { key, status: 'loading', version: null, error: null }))
    load(documentId, v).then(
      version => { if (live) setState({ key, status: 'ready', version, error: null }) },
      error => { if (live) setState({ key, status: 'error', version: null, error }) },
    )
    return () => { live = false }
  }, [key, attempt]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return { status: 'idle', version: null, error: null, retry: () => {} }
  const current = state.key === key ? state : { status: 'loading', version: null, error: null }
  return { status: current.status, version: current.version, error: current.error, retry: () => setAttempt(n => n + 1) }
}

export async function restoreServerVersion(documentId, n) {
  const result = await api().documents.restore(documentId, n, { requestId: newRequestId('restore') })
  await Promise.race([remote()?.reached('documents', documentId, result.rev), new Promise(resolve => setTimeout(resolve, 10_000))])
  return result
}
