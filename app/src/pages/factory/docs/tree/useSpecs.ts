import { useMemo } from 'react'
import { useRecords } from '../../kit/useEdits.ts'
import type { DocKind } from '../../kit/spec.ts'
import { placeInSections, type PlacedSection } from './place.ts'
import { COLLECTION, SECTIONS, placed, type Spec } from './sections.ts'

export function useSpecs(kind: DocKind, project: string): { records: Spec[]; sections: PlacedSection<Spec>[] } {
  const all = useRecords(COLLECTION[kind], project)
  return useMemo(() => {
    const records = placed(kind, all)
    return { records, sections: placeInSections(records, SECTIONS[kind].map(section => section.id)) }
  }, [kind, all])
}
