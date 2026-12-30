export type Item = { str?: string; hasEOL?: boolean; transform?: number[]; width?: number; height?: number }
export type Line = { text: string; items: Item[]; whole: boolean }

type Edge = 'left' | 'right' | 'middle'
type Group = Record<Edge, number> & { text: string }
type Column = { at: Group; edges: Edge[]; left: number; right: number }
type Row = { groups: Group[]; y: number; size: number }
type Table = { columns: Column[]; rows: { index: number; cells: string[] }[]; top: number; bottom: number; fits: number }
export type Columns = Column[] | null

const EDGES: readonly Edge[] = ['left', 'right', 'middle']
const WIDE = 0.8
const APART = 4
const CLOSE = 2.2
const SLACK = 0.15
const EVEN = 0.5
const MOST = 100

function rowOf({ items, whole }: Line): Row | null {
  if (!whole) return null
  const groups: Group[] = []
  let y: number | null = null
  let size = 0
  let between = ''
  for (const { str = '', transform = [], width, height } of items) {
    if (!str.trim()) {
      between += str
      continue
    }
    const [scale = 0, turned = 0, slanted = 0, up = 0, left, base] = transform
    if (left === undefined || base === undefined || !width || turned || slanted > up || scale < 0) return null
    const tall = height || Math.abs(up)
    if (!tall) return null
    const right = left + width
    const last = groups.at(-1)
    if (last && left < last.right - tall) return null
    if (last && left - last.right < WIDE * Math.max(tall, size)) {
      last.text += between + str
      last.right = right
      last.middle = (last.left + right) / 2
    } else groups.push({ text: str, left, right, middle: (left + right) / 2 })
    between = ''
    y ??= base
    size = Math.max(size, tall)
  }
  return y === null || groups.length > MOST ? null : { groups, y, size }
}

function spreadEvenly(groups: readonly Group[]): boolean {
  const gaps = groups.slice(1).map((group, at) => group.left - (groups[at]?.right ?? 0))
  return Math.max(...gaps) - Math.min(...gaps) < EVEN
}

const columnsOf = (groups: readonly Group[]): Column[] => groups.map(at => ({ at, edges: [...EDGES], left: at.left, right: at.right }))

function placeOf({ groups, size }: Row, columns: readonly Column[]): { places: { column: number; edges: Edge[] }[] | null; beside: boolean } {
  const places: { column: number; edges: Edge[] }[] = []
  let beside = false
  let clear = true
  for (const group of groups) {
    const [low, high] = [Math.min(group.left, group.right) - size, Math.max(group.left, group.right) + size]
    const close = columns.flatMap((column, index) => (Math.min(column.left, column.right, column.at.right) <= high && Math.max(column.left, column.right, column.at.left) >= low ? [{ column, index }] : []))
    const touched = close.filter(({ column }) => group.left < column.right && group.right > column.left)
    const fitting = close.flatMap(({ column: { at, edges }, index }) => {
      const same = edges.filter(edge => Math.abs(group[edge] - at[edge]) <= SLACK * size)
      return same.length ? [{ column: index, edges: same }] : []
    })
    const [fit] = fitting
    if (!touched.length && !fit) beside = true
    if (!fit || fitting.length > 1 || touched.some(({ index }) => index !== fit.column) || places.some(place => place.column >= fit.column)) clear = false
    else places.push(fit)
  }
  return { places: clear ? places : null, beside }
}

function accept(table: Table, index: number, { groups, y }: Row, places: { column: number; edges: Edge[] }[]): void {
  const cells: string[] = []
  for (const [at, { column, edges }] of places.entries()) {
    const [known, group] = [table.columns[column], groups[at]]
    if (!known || !group) continue
    known.edges = edges
    known.left = Math.min(known.left, group.left)
    known.right = Math.max(known.right, group.right)
    while (cells.length < column) cells.push('')
    cells.push(group.text.replace(/\s+/g, ' ').trim())
  }
  table.rows.push({ index, cells })
  table.top = Math.max(table.top, y)
  table.bottom = Math.min(table.bottom, y)
  if (groups.length > 1) table.fits++
}

export function tabled(lines: readonly Line[], before: Columns): { texts: string[]; columns: Columns } {
  const texts = lines.map(line => line.text)
  let table: Table | null = null
  let unclear: { top: number; bottom: number } | null = null
  let above: Row | null = null
  let carried = before
  let columns: Columns = before
  const close = () => {
    if (table && table.fits > 1) {
      for (const { index, cells } of table.rows) texts[index] = cells.join('\t')
      columns = table.columns
    }
    table = null
  }
  const near = ({ y, size }: Row, { top, bottom }: { top: number; bottom: number }) => y <= top + size && y >= bottom - APART * size
  for (const [index, line] of lines.entries()) {
    const row = rowOf(line)
    if (!row) continue
    const last = above
    above = row
    if (table && !near(row, table)) close()
    if (unclear && !near(row, unclear)) unclear = null
    if (unclear) {
      unclear.bottom = Math.min(unclear.bottom, row.y)
      continue
    }
    const open = table as Table | null
    if (open) {
      const { places, beside } = placeOf(row, open.columns)
      if (row.groups.length > 1 && beside) {
        unclear = { top: open.top, bottom: Math.min(open.bottom, row.y) }
        table = null
      } else if (places && (row.groups.length > 1 || !places[0]?.column || open.bottom - row.y <= CLOSE * row.size)) accept(open, index, row, places)
      else open.bottom = Math.min(open.bottom, row.y)
      continue
    }
    if (row.groups.length < 3 || spreadEvenly(row.groups)) continue
    const known = carried && placeOf(row, carried).places ? carried : null
    carried = null
    if (!known && last && last.groups.length > 1 && Math.abs(last.y - row.y) <= CLOSE * row.size) {
      unclear = { top: Math.max(last.y, row.y), bottom: Math.min(last.y, row.y) }
      continue
    }
    const started: Table = { columns: known ?? columnsOf(row.groups), rows: [], top: row.y, bottom: row.y, fits: known ? 1 : 0 }
    const { places } = placeOf(row, started.columns)
    if (!places) continue
    accept(started, index, row, places)
    table = started
  }
  close()
  return { texts, columns }
}
