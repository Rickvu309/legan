import { useMemo } from 'react'
import { useStore } from '../../../../lib/store.ts'
import { useOpenCounts } from '../../suggest/index.ts'
import type { DocKind } from '../../kit/spec.ts'

export type SpecCounts = { suggestions: ReadonlyMap<string, number>; comments: ReadonlyMap<string, number> }

export function useCounts(kind: DocKind, project: string): SpecCounts {
  const suggestions = useOpenCounts(project)
  const threads = useStore(s => s.factoryComments)
  const comments = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { on, project: at, resolvedAt } of threads ?? []) if (at === project && on.kind === kind && !resolvedAt) counts.set(on.id, (counts.get(on.id) ?? 0) + 1)
    return counts
  }, [threads, kind, project])
  return useMemo(() => ({ suggestions, comments }), [suggestions, comments])
}
