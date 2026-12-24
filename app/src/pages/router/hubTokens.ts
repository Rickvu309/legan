import type { HubTotal, HubUsageWeek } from '../../../../shared/index.ts'

type Numbers = Pick<HubTotal, 'fresh' | 'cached' | 'written' | 'output'>

export type TokenRow = { id: string; name: string; requests: number; notCounted: number; numbers: Numbers | null }

export type Grouping = 'day' | 'computer' | 'account' | 'model' | 'tool'

export type TokenTable = { rows: TokenRow[]; week: TokenRow; ownTools: number }

const REST = 'other'
const DAY = 24 * 60 * 60_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const GROUPINGS: readonly { value: Grouping; label: string; column: string }[] = [
  { value: 'day', label: 'By day', column: 'Day' },
  { value: 'computer', label: 'By computer', column: 'Computer' },
  { value: 'account', label: 'By account', column: 'Account' },
  { value: 'model', label: 'By model', column: 'Model' },
  { value: 'tool', label: 'By tool', column: 'Tool' },
]

const figures = new Intl.NumberFormat('en-US')

export const figure = (n: number): string => figures.format(n)

const iso = (at: number): string => new Date(at).toISOString().slice(0, 10)

const mondayOf = (day: string): string => {
  const at = Date.parse(day)
  return iso(at - (new Date(at).getUTCDay() + 6) % 7 * DAY)
}

export const thisWeek = (now = new Date()): string => mondayOf(iso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())))

const dateText = (at: Date): string => `${MONTHS[at.getUTCMonth()]} ${at.getUTCDate()}`

const dayText = (day: string): string => {
  const at = new Date(day)
  return `${DAYS[at.getUTCDay()]}, ${dateText(at)}`
}

export function weekText(from: string, current: string): string {
  const start = new Date(from)
  const end = new Date(start.getTime() + 6 * DAY)
  const text = start.getUTCMonth() === end.getUTCMonth() ? `${dateText(start)}–${end.getUTCDate()}` : `${dateText(start)} – ${dateText(end)}`
  return end.getUTCFullYear() === new Date(current).getUTCFullYear() ? text : `${text}, ${end.getUTCFullYear()}`
}

export function weeksSince(first: string | null, current: string): string[] {
  const oldest = first ? Date.parse(mondayOf(first)) : Infinity
  const weeks = [current]
  for (let at = Date.parse(current) - 7 * DAY; at >= oldest; at -= 7 * DAY) weeks.push(iso(at))
  return weeks
}

function sumOf(id: string, name: string, totals: readonly HubTotal[]): TokenRow {
  const row: TokenRow = { id, name, requests: 0, notCounted: 0, numbers: null }
  for (const { requests, notCounted, fresh, cached, written, output } of totals) {
    row.requests += requests
    row.notCounted += notCounted
    if (requests === notCounted) continue
    const sum = row.numbers ?? { fresh: 0, cached: 0, written: 0, output: 0 }
    row.numbers = { fresh: sum.fresh + fresh, cached: sum.cached + cached, written: sum.written + written, output: sum.output + output }
  }
  return row
}

const size = ({ numbers }: TokenRow): number => numbers ? numbers.fresh + numbers.cached + numbers.written + numbers.output : -1

export function tokenTable({ rows, callers, accounts }: HubUsageWeek, by: Grouping): TokenTable {
  const read: Record<Grouping, (row: HubUsageWeek['rows'][number]) => [string, string]> = {
    day: ({ day }) => [day, dayText(day)],
    computer: ({ caller }) => [caller, caller === REST ? 'Other computers' : callers.find(({ id }) => id === caller)?.name ?? 'Unnamed computer'],
    account: ({ account }) => [account, account === REST ? 'Other accounts' : accounts.find(({ id }) => id === account)?.name ?? 'Unnamed account'],
    model: ({ model }) => [model, model === REST ? 'Other models' : model],
    tool: ({ kind }) => kind === null ? ['own', 'Your own tools'] : ['legan', 'Legan’s jobs'],
  }
  const groups = new Map<string, { name: string; totals: HubTotal[] }>()
  for (const row of rows) {
    const [id, name] = read[by](row)
    const group = groups.get(id) ?? { name, totals: [] }
    group.totals.push(row)
    groups.set(id, group)
  }
  const sums = [...groups].map(([id, { name, totals }]) => sumOf(id, name, totals))
  return {
    rows: sums.sort(by === 'day' ? (a, b) => a.id.localeCompare(b.id) : (a, b) => size(b) - size(a) || a.name.localeCompare(b.name)),
    week: sumOf('week', 'Week', rows),
    ownTools: rows.reduce((sum, { kind, requests }) => kind === null ? sum + requests : sum, 0),
  }
}

export const requestCount = (n: number): string => `${figure(n)} ${n === 1 ? 'request' : 'requests'}`

export function weekLine(week: HubUsageWeek): string {
  if (!week.first) return ''
  const requests = week.rows.reduce((sum, row) => sum + row.requests, 0)
  return requests ? `${requestCount(requests)} this week.` : 'No requests this week.'
}
