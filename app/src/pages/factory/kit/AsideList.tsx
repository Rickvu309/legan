import { SidebarItem } from '../../../design-system/index.ts'
import { KINDS, recordPath, type RecordKind } from './kinds.ts'

type AsideListProps = { kind: RecordKind; records: readonly { key: string; title: string }[]; current: string | null; empty: string }

export function AsideList({ kind, records, current, empty }: AsideListProps) {
  if (!records.length) return <p className="fac-aside-empty">{empty}</p>
  return (
    <nav aria-label={KINDS[kind].plural}>
      {records.map(one => (
        <SidebarItem key={one.key} icon="docRow" to={recordPath(kind, one.key)} current={one.key === current}>{one.title}</SidebarItem>
      ))}
    </nav>
  )
}
