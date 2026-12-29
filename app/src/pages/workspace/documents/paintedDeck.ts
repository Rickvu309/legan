import { useEffect, useRef, useState } from 'react'
import type { Doc, PaintedDeck, SlideEdit } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { api, newRequestId } from '../../../lib/remote/index.ts'
import { prebuiltDeck } from './anySlide.ts'

export type Painting =
  | { status: 'loading'; deck: null }
  | { status: 'ready'; deck: PaintedDeck; show: (deck: PaintedDeck) => void }
  | { status: 'error'; deck: null; error: unknown; retry: () => void }

export const fetchSlides = (id: string, { version, signal }: { version?: number; signal?: AbortSignal } = {}) =>
  api().request<PaintedDeck>('GET', `/documents/${encodeURIComponent(id)}${version ? '/versions/' + version : ''}/slides`, { signal })

type Prebuilt = { painting: PaintedDeck; pptx: string }

const prebuiltDecks = import.meta.env?.VITE_LEGAN_REMOTE === '1' ? null : () => import('./demoDecks.json', { with: { type: 'json' } })

async function loadPrebuilt(id: string): Promise<Prebuilt> {
  const decks: Record<string, unknown> | undefined = (await prebuiltDecks?.())?.default
  if (!decks?.[id]) throw new Error(`There is no prebuilt deck ${id}.`)
  return decks[id] as Prebuilt
}

export async function prebuiltPowerPoint(id: string) {
  const { pptx } = await loadPrebuilt(id)
  return new Blob([Uint8Array.from(atob(pptx), c => c.charCodeAt(0))], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
}

export const slideServer = {
  newId: () => newRequestId('edit'),
  save: (id: string, edit: SlideEdit, options: { requestId: string; keepalive: boolean }) => api().documents.editSlide(id, edit, options),
}

const seen = new Map<string, PaintedDeck>()

type Loaded = { id: string | undefined; deck: PaintedDeck | null; error: unknown }

export function usePaintedDeck(doc: Pick<Doc, 'id' | 'design'> | undefined, building: PaintedDeck | null = null): Painting | null {
  const id = doc?.id
  const stored = !!doc?.design
  const prebuilt = prebuiltDeck(doc)
  const [loaded, setLoaded] = useState<Loaded>({ id, deck: null, error: null })
  const [attempt, setAttempt] = useState(0)
  const shown = useRef({ id, rev: 0 })
  if (shown.current.id !== id) shown.current = { id, rev: 0 }
  const live = useRef(building)
  live.current = building
  const retry = () => setAttempt(n => n + 1)
  useEffect(() => {
    if (building) setLoaded({ id, deck: building, error: null })
  }, [id, building])
  useEffect(() => {
    if (!id || !stored || live.current) return undefined
    const leave = new AbortController()
    setLoaded(now => (now.id === id && !now.error ? now : { id, deck: null, error: null }))
    const slides = prebuilt ? loadPrebuilt(prebuilt).then(({ painting }) => painting) : fetchSlides(id, { signal: leave.signal })
    slides.then(deck => {
      if (leave.signal.aborted || deck.rev < shown.current.rev) return
      seen.set(id, deck)
      setLoaded({ id, deck, error: null })
    }, (error: unknown) => {
      if (leave.signal.aborted) return
      setLoaded(now => {
        const kept = now.deck ?? seen.get(id)
        if (kept) toast('Couldn’t load the latest slides', { tone: 'error', replaceKey: 'deck-' + id, action: 'Try again', onAction: retry })
        return { id, deck: kept ?? null, error }
      })
    })
    return () => leave.abort()
  }, [id, stored, doc?.design, !building, attempt]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!id || (!stored && !building)) return null
  const deck = building ?? (loaded.id === id ? loaded.deck : null) ?? seen.get(id)
  const show = (next: PaintedDeck) => {
    if (next.rev < (seen.get(id)?.rev ?? 0)) return
    seen.set(id, next)
    if (shown.current.id !== id) return
    shown.current.rev = next.rev
    setLoaded({ id, deck: next, error: null })
  }
  if (deck) return { status: 'ready', deck, show }
  return loaded.id === id && loaded.error ? { status: 'error', deck: null, error: loaded.error, retry } : { status: 'loading', deck: null }
}
