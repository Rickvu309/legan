import { useMemo } from 'react'
import type { Requirement } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { useRecords } from '../kit/useEdits.ts'

export function useRequirements(project: string): Requirement[] {
  const live = useRecords('requirements', project)
  const saved = useStore(s => s.requirements)
  return useMemo(() => {
    const ids = new Set(live.map(r => r.id))
    return [...live, ...(saved ?? []).filter(r => r.project === project && !ids.has(r.id)).map(r => ({ ...r, archivedAt: r.archivedAt ?? r.createdAt }))]
  }, [live, saved, project])
}
