import type { RunId } from '../../platform/index.ts'
import type { RunState } from './states.ts'

export type RunLink = { id: RunId; session_id: string; root: RunId; state: RunState; tool: string | null; moved?: RunId | null }

type Step = RunLink & { retry?: Step; next?: Step }

export function linkRuns(links: readonly RunLink[]): (asked: RunId) => RunId[] {
  const byId = new Map<RunId, Step>()
  const byRoot = new Map<RunId, Step>()
  const bySession = new Map<string, Step>()
  for (const link of links) {
    const step: Step = { ...link }
    const attempt = byRoot.get(step.root)
    const previous = bySession.get(step.session_id)
    if (attempt) attempt.retry = step
    if (previous) previous.next = step
    byId.set(step.id, step)
    byRoot.set(step.root, step)
    bySession.set(step.session_id, step)
  }

  return asked => {
    const ids = new Set<RunId>()
    let step = byId.get(asked)
    while (step && !ids.has(step.id)) {
      ids.add(step.id)
      if (step.moved) step = byId.get(step.moved)
      else if (step.retry) step = step.retry
      else {
        const { next } = step
        if (step.state !== 'waiting_input' || !next || next.tool !== step.tool || (next.root !== next.id && !ids.has(next.root))) break
        step = next
      }
    }
    return [...ids]
  }
}
