import type { ReactNode } from 'react'
import { EmptyState, PaneSection, PropertyRow, PropertySection, Row } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import type { StageGroup } from '../kit/stages.ts'
import { recordPath, type RecordKind } from '../kit/kinds.ts'

export type Relation = { id: string; kind: RecordKind; key: string; title: string; mark: ReactNode; words: string; group?: StageGroup }

export type RelationGroup = { label: string; icon: string; rows: Relation[]; beside?: true; content?: ReactNode }

export function Relations({ groups, empty }: { groups: RelationGroup[]; empty: string }) {
  const filled = groups.filter(group => group.rows.length)
  if (!filled.length) return <EmptyState variant="compact" title="Nothing linked yet" text={empty} />
  return filled.map(group => (
    <PaneSection key={group.label} label={group.label} icon={group.icon} count={group.rows.length}>
      {group.content ? <div className="doc-pane-content">{group.content}</div> : group.rows.map(row => (
        <Row key={row.id} title={<>{row.title || row.key}<small>{row.title ? `${row.key}, ${row.words}` : row.words}</small></>} leading={row.mark} to={recordPath(row.kind, row.key)} />
      ))}
    </PaneSection>
  ))
}

const SHOWN = 5

export function LinkedBeside({ groups, onAll }: { groups: RelationGroup[]; onAll: () => void }) {
  return groups.filter(group => group.beside && group.rows.length).map(({ label, rows }) => (
    <PropertySection key={label} title={label}>
      {rows.slice(0, SHOWN).map(row => <PropertyRow key={row.id} icon={<>{row.mark}</>} label={row.words} href={hrefTo(recordPath(row.kind, row.key))}>{row.title || row.key}</PropertyRow>)}
      {rows.length > SHOWN && <PropertyRow className="doc-show-all" label={label} onClick={onAll}>{`Show all ${rows.length}`}</PropertyRow>}
    </PropertySection>
  ))
}
