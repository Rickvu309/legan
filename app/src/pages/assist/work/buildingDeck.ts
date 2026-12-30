import { useEffect, useMemo, useSyncExternalStore, type ComponentProps } from 'react'
import type { AgentSession, Doc, Issue, PaintedDeck } from '../../../../../shared/index.ts'
import { api, useLiveSession } from '../../../lib/remote/index.ts'
import { isLive, latestRun } from '../../../lib/agent/agentSession.ts'
import { useStore } from '../../../lib/store.ts'
import { slideSteps } from '../resultDraft.ts'
import { sessionDocumentIds } from '../sessionDocuments.ts'
import { previewId, previewStatus, previewSteps, type SlideCount } from './deckPreview.ts'
import type { DocumentSurface } from '../../workspace/documents/index.ts'

export type Building = NonNullable<ComponentProps<typeof DocumentSurface>['liveDeck']>

type Session = Pick<AgentSession, 'id' | 'runs' | 'activities'> & Partial<AgentSession>

type Loaded = { deck: PaintedDeck | null; steps: number; asking: Promise<void> | null; readers: number; again?: ReturnType<typeof setTimeout> | undefined }

const loaded = new Map<string, Loaded>()
const KEPT = 10
const RETRY_MS = 4000

const watching = new Set<() => void>()
const watch = (tell: () => void) => {
  watching.add(tell)
  return () => { watching.delete(tell) }
}

const notMadeYet = (error: unknown) => (error as { status?: number } | null)?.status === 404

function hold(run: string): Loaded {
  const held = loaded.get(run) ?? { deck: null, steps: -1, asking: null, readers: 0 }
  loaded.delete(run)
  loaded.set(run, held)
  for (const old of [...loaded.keys()].slice(0, -KEPT)) loaded.delete(old)
  return held
}

function forget(held: Loaded) {
  clearTimeout(held.again)
  held.again = undefined
  held.steps = -1
}

function retry(run: string, held: Loaded, steps: number) {
  forget(held)
  ask(run, held, steps)
}

function ask(run: string, held: Loaded, steps: number) {
  if (steps <= held.steps) return
  held.steps = steps
  clearTimeout(held.again)
  held.again = undefined
  const before = held.asking ?? Promise.resolve()
  held.asking = before.then(async () => {
    if (held.steps !== steps) return
    try {
      const deck = await api().request<PaintedDeck>('GET', `/decks/runs/${encodeURIComponent(run)}`)
      if (deck.rev < (held.deck?.rev ?? 0)) return
      held.deck = deck
      for (const tell of [...watching]) tell()
    } catch (error) {
      if (notMadeYet(error) || held.steps !== steps) return
      if (held.readers) held.again = setTimeout(retry, RETRY_MS, run, held, steps)
      else forget(held)
    }
  })
}

export function useRunDeck(run: string | null, steps: number): PaintedDeck | null {
  const hosted = useStore(s => !!s.remote)
  const deck = useSyncExternalStore(watch, () => (run ? loaded.get(run)?.deck ?? null : null))
  const id = hosted && steps > 0 ? run : null
  useEffect(() => {
    if (!id) return undefined
    const held = hold(id)
    held.readers++
    ask(id, held, steps)
    return () => {
      held.readers--
      if (!held.readers && held.again) forget(held)
    }
  }, [id, steps])
  return deck
}

function progress({ slides, waiting }: PaintedDeck): string {
  if (waiting) return 'Legan is waiting for a free place to go on with this deck.'
  const ready = slides.filter(slide => slide.ready).length
  if (slides.some(slide => slide.ready !== undefined) && ready < slides.length) return `Legan is making this deck. ${ready} of ${slides.length} slides are ready.`
  return slides.length === 1 ? 'Legan is making this deck. 1 slide so far.' : `Legan is making this deck. ${slides.length} slides so far.`
}

export function SlideSteps({ session, onCount }: { session: Session; onCount: (count: SlideCount) => void }) {
  const live = useLiveSession(session)
  const run = latestRun(live)
  const steps = slideSteps(live.activities, run?.id)
  useEffect(() => onCount({ run: run?.id, steps }), [onCount, run?.id, steps])
  return null
}

export function useBuildingDeck(session: Session, count: SlideCount | null, issue: Issue | undefined, docs: Doc[]): { building: Building | null; docs: Doc[] } {
  const run = latestRun(session)
  const deck = useRunDeck(run?.id ?? null, isLive(run) ? previewSteps(run?.id, count) : 0)
  const made = useMemo(() => (deck && run ? { run: run.id, deck } : null), [deck, run?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const target = useStore(s => s.agentRuns?.find(r => r.id === run?.id)?.document) ?? issue?.document ?? session.document
  const note = useStore(s => previewStatus(run, '', s.agentRuns?.find(r => r.id === run?.id), s.computers).note)
  const changed = docs.find(d => d.id === target && d.design)
  const state = run?.state
  useEffect(() => {
    if (!run || isLive(run) || run.saving || !changed || !loaded.delete(run.id)) return
    for (const tell of watching) tell()
  }, [run, changed])
  const building = useMemo((): Building | null => {
    if (!made) return null
    const { deck } = made
    if (changed) return isLive({ state }) ? { doc: changed, deck, session, line: 'Legan is changing this deck. Slides update as it works.' } : null
    const id = previewId(made.run, docs, sessionDocumentIds(session))
    if (!id) return null
    const project = session.project ?? issue?.project
    return {
      deck, session, ...previewStatus(run, progress(deck)), note,
      doc: { id, kind: 'deck', title: deck.slides[0]?.title || 'New deck', owner: null, createdBy: 'legan', updatedBy: 'legan', updatedAt: new Date().toISOString(), ...(project && { project }), ...(session.issue && { issue: session.issue }) },
    }
  }, [made, changed, state, run, note, docs, session, issue])
  const title = building?.doc.title
  const listed = useMemo(() => (building && !docs.some(d => d.id === building.doc.id) ? [...docs, building.doc] : docs), [docs, building?.doc.id, title]) // eslint-disable-line react-hooks/exhaustive-deps
  return { building, docs: listed }
}
