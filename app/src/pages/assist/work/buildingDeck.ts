import { useEffect, useMemo, useState, type ComponentProps } from 'react'
import type { AgentSession, Doc, Issue, PaintedDeck } from '../../../../../shared/index.ts'
import { api, useLiveSession } from '../../../lib/remote/index.ts'
import { isLive, latestRun } from '../../../lib/agent/agentSession.ts'
import { useStore } from '../../../lib/store.ts'
import type { DocumentSurface } from '../../workspace/documents/index.ts'

export type Building = NonNullable<ComponentProps<typeof DocumentSurface>['liveDeck']>

type Session = Pick<AgentSession, 'id' | 'runs' | 'activities'> & Partial<AgentSession>

const CUT_SHORT: Partial<Record<string, string>> = {
  failed: 'Legan couldn’t finish this deck. These slides aren’t saved.',
  stopped: 'You stopped this deck. These slides aren’t saved.',
  lost: 'Legan lost contact with the computer making this deck. It goes on when the computer is back.',
}

type Loaded = { deck: PaintedDeck | null; steps: number; asking: Promise<boolean> | null }

const loaded = new Map<string, Loaded>()
const KEPT = 10
const SLIDE_TOOLS = 'mcp__legan__'
const RETRY_MS = 4000

const notMadeYet = (error: unknown) => (error as { status?: number } | null)?.status === 404

function ask(run: string, steps: number): Promise<boolean> {
  const held = loaded.get(run) ?? { deck: null, steps: -1, asking: null }
  loaded.delete(run)
  loaded.set(run, held)
  for (const old of [...loaded.keys()].slice(0, -KEPT)) loaded.delete(old)
  if (steps > held.steps) {
    held.steps = steps
    const before = held.asking ?? Promise.resolve(true)
    held.asking = before.then(async () => {
      if (held.steps !== steps) return true
      try {
        const deck = await api().request<PaintedDeck>('GET', `/decks/runs/${encodeURIComponent(run)}`)
        if (deck.rev >= (held.deck?.rev ?? 0)) held.deck = deck
        return true
      } catch (error) {
        if (notMadeYet(error)) return true
        if (held.steps === steps) held.steps = -1
        return false
      }
    })
  }
  return held.asking ?? Promise.resolve(true)
}

export function useRunDeck(run: string | null, steps: number): PaintedDeck | null {
  const hosted = useStore(s => !!s.remote)
  const [, show] = useState(0)
  const id = hosted && steps > 0 ? run : null
  useEffect(() => {
    if (!id) return undefined
    let here = true
    let again: ReturnType<typeof setTimeout> | undefined
    const load = () => void ask(id, steps).then(done => {
      if (!here) return
      show(n => n + 1)
      if (!done) again = setTimeout(load, RETRY_MS)
    })
    load()
    return () => {
      here = false
      clearTimeout(again)
    }
  }, [id, steps])
  return run ? loaded.get(run)?.deck ?? null : null
}

function progress({ slides, waiting }: PaintedDeck): string {
  if (waiting) return 'Legan is waiting for a free place to go on with this deck.'
  const ready = slides.filter(slide => slide.ready).length
  if (slides.some(slide => slide.ready !== undefined) && ready < slides.length) return `Legan is making this deck. ${ready} of ${slides.length} slides are ready.`
  return slides.length === 1 ? 'Legan is making this deck. 1 slide so far.' : `Legan is making this deck. ${slides.length} slides so far.`
}

export function SlideSteps({ session, onCount }: { session: Session; onCount: (steps: number) => void }) {
  const live = useLiveSession(session)
  const run = latestRun(live)
  const steps = live.activities.filter(a => a.runId === run?.id && a.action?.tool.startsWith(SLIDE_TOOLS) && a.action.state !== 'active').length
  useEffect(() => onCount(steps), [onCount, steps])
  return null
}

export function useBuildingDeck(session: Session, steps: number, issue: Issue | undefined, docs: Doc[]): { building: Building | null; docs: Doc[] } {
  const run = latestRun(session)
  const deck = useRunDeck(run?.id ?? null, isLive(run) ? steps : 0)
  const made = useMemo(() => (deck && run ? { run: run.id, deck } : null), [deck, run?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const target = useStore(s => s.agentRuns?.find(r => r.id === run?.id)?.document) ?? issue?.document ?? session.document
  const changed = docs.find(d => d.id === target && d.design)
  const state = run?.state
  const building = useMemo((): Building | null => {
    if (!made) return null
    const { deck } = made
    if (changed) return isLive({ state }) ? { doc: changed, deck, session, line: 'Legan is changing this deck. Slides update as it works.' } : null
    const id = `deck-${made.run}`
    if (docs.some(d => d.id === id)) return null
    const project = session.project ?? issue?.project
    return {
      deck, session, line: progress(deck), note: CUT_SHORT[state ?? ''],
      doc: { id, kind: 'deck', title: deck.slides[0]?.title || 'New deck', owner: null, createdBy: 'legan', updatedBy: 'legan', updatedAt: new Date().toISOString(), ...(project && { project }), ...(session.issue && { issue: session.issue }) },
    }
  }, [made, changed, state, docs, session, issue])
  const title = building?.doc.title
  const listed = useMemo(() => (building && !docs.some(d => d.id === building.doc.id) ? [...docs, building.doc] : docs), [docs, building?.doc.id, title]) // eslint-disable-line react-hooks/exhaustive-deps
  return { building, docs: listed }
}
