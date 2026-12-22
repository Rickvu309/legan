import type { Doc, DocumentVersion, PaintedDeck } from '../../../../../shared/index.ts'
import { update } from '../../store.ts'
import sample from './paintedSample.json' with { type: 'json' }

export const paintedSample = sample as PaintedDeck

type Answer = { status?: number; body?: unknown; file?: string; wait?: Promise<unknown> }

export function serve(answers: Record<string, () => Answer>) {
  const real = globalThis.fetch
  const asked: string[] = []
  globalThis.fetch = async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const { pathname, search } = new URL(String(url), location.origin)
    if (!pathname.startsWith('/api/')) return real(url, init)
    const path = pathname.slice('/api'.length) + search
    asked.push(`${init.method ?? 'GET'} ${path}`)
    const { status = 200, body = { error: { code: 'not_found', message: 'Not in this stand-in' } }, file, wait } = answers[path]?.() ?? { status: 404 }
    await wait
    if (file) return new Response(new Blob(['deck']), { status, headers: { 'content-disposition': `attachment; filename="${file}"` } })
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }
  return { asked, restore: () => { globalThis.fetch = real } }
}

export function paintedDoc(id: string): Doc {
  return {
    id, kind: 'deck', title: paintedSample.slides[0]!.title, autoTitle: false, owner: null, pinned: false, draft: false, team: 'mkt', project: 'q1-launch', issue: null,
    createdBy: 'legan', updatedBy: 'legan', updatedAt: '2026-12-16T09:40:00.000Z', design: { format: 'airdesign-1', fold: {} },
  }
}

export const paintedVersion = (id: string, n: number, more: Partial<DocumentVersion> = {}) => ({
  id: `ver_${id}_${n}`, document: id, n, kind: 'deck', reason: 'agent', by: 'legan', run: `run-${n}`, restoredFrom: null, applied: true, rev: n, at: `2026-12-16T09:${10 + n * 10}:00.000Z`, ...more,
}) as DocumentVersion

export function addPaintedDeck(id: string, versions = [paintedVersion(id, 1)]) {
  update(s => ({ documents: [paintedDoc(id), ...s.documents], documentVersions: [...versions, ...(s.documentVersions ?? [])] }))
}

export function serveDemoDeck() {
  const real = globalThis.fetch
  globalThis.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
    if (!String(url instanceof Request ? url.url : url).endsWith('/api/documents/mekong-dd-view/slides')) return real(url, init)
    return Response.json((await import('./mekongDeck.json', { with: { type: 'json' } })).default)
  }
  return () => { globalThis.fetch = real }
}
