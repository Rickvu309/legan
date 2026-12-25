import type { DataTableKey } from '../../DataTable/DataTable.tsx'
import type { PlacedSection } from './rows.ts'

export interface RecordTableMove {
  id: DataTableKey
  group: string
  before: DataTableKey | null
}

export interface RowDrop {
  move: RecordTableMove
  line: number | null
  into: string | null
}

export function dropAt<T>(sections: PlacedSection<T>[], id: DataTableKey, y: number, sorted: boolean): RowDrop | null {
  const section = sections.find(each => y < each.top + each.height) ?? sections.at(-1)
  if (!section) return null
  const { rows } = section
  const group = section.group.id
  const own = rows.findIndex(row => row.key === id)
  if (sorted || !rows.length) return own >= 0 ? null : { move: { id, group, before: null }, line: null, into: group }
  const under = rows.findIndex(row => y < row.top + row.height / 2)
  const spot = under < 0 ? rows.length : under
  const last = rows.at(-1)!
  if (own >= 0 && (spot === own || spot === own + 1)) return null
  return { move: { id, group, before: rows[spot]?.key ?? null }, line: rows[spot]?.top ?? last.top + last.height, into: null }
}
