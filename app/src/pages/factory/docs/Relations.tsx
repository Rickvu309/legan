import type { ReactNode } from 'react'
import { EmptyState, PaneSection, Row } from '../../../design-system/index.ts'
import { recordPath, type RecordKind } from '../kit/kinds.ts'

export type Relation = { id: string; kind: RecordKind; key: string; title: string; mark: ReactNode; words: string }

export type RelationGroup = { label: string; icon: string; rows: Relation[]; action?: ReactNode }

export function Relations({ groups, empty }: { groups: RelationGroup[]; empty: string }) {
  const filled = groups.filter(group => group.rows.length || group.action)
  if (!filled.length) return <EmptyState variant="compact" title="Nothing linked yet" text={empty} />
  return filled.map(group => (
    <PaneSection key={group.label} label={group.label} icon={group.icon} count={group.rows.length} action={group.action}>
      {group.rows.map(row => (
        <Row key={row.id} title={<>{row.title || row.key}<small>{row.title ? `${row.key}, ${row.words}` : row.words}</small></>} leading={row.mark} to={recordPath(row.kind, row.key)} />
      ))}
    </PaneSection>
  ))
}
