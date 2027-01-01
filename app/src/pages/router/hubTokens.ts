import type { HubTotal } from '../../../../shared/index.ts'
import { capital } from '../../lib/hubs/hubs.ts'

type Numbers = Pick<HubTotal, 'fresh' | 'cached' | 'written' | 'output'>

type Count = Numbers & { model: string | null; notCounted: number; requests?: number }

type Names = { id: string; machine?: string | null; name: string | null; former?: true }[]

export type Week = { from: string; first: string | null; since?: string | null; callers?: Names; accounts?: Names; hubs?: Names; rows: (Count & { day: string; caller?: string; account?: string; hub?: string; kind: string | null; work?: string })[] }

export type Words = { unit: 'request' | 'job'; never: { label: string; description: string }; lost: (n: number) => string }

export type TokenRow = { id: string; name: string; requests: number; notCounted: number; numbers: Numbers & { total: number } | null }

export type Grouping = 'day' | 'computer' | 'account' | 'model' | 'tool' | 'work' | 'hub'

export type TokenTable = { rows: TokenRow[]; week: TokenRow; ownTools: number }

const REST = 'other'
const FORMER = 'former:'
const DAY = 24 * 60 * 60_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export type Choice = { value: Grouping; label: string; column: string }

export const GROUPINGS: readonly Choice[] = [
  { value: 'day', label: 'By day', column: 'Day' },
  { value: 'computer', label: 'By computer', column: 'Computer' },
  { value: 'account', label: 'By account', column: 'Account' },
  { value: 'model', label: 'By model', column: 'Model' },
  { value: 'tool', label: 'By tool', column: 'Tool' },
]

export const OWN_GROUPINGS: readonly Choice[] = [...GROUPINGS.filter(({ value }) => value !== 'computer' && value !== 'account'), { value: 'hub', label: 'By hub', column: 'Hub' }]

export const HUB_WORDS: Words = {
  unit: 'request',
  never: { label: 'No requests this week', description: 'Counts show here a few minutes after a computer first uses the hub.' },
  lost: n => `No token count arrived with ${n === 1 ? 'this answer' : 'these answers'}`,
}

const figures = new Intl.NumberFormat('en-US')

export const figure = (n: number): string => figures.format(n)

const iso = (at: number): string => new Date(at).toISOString().slice(0, 10)

const mondayOf = (day: string): string => {
  const at = Date.parse(day)
  return iso(at - (new Date(at).getUTCDay() + 6) % 7 * DAY)
}

export const dayOf = (at: Date): string => iso(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()))

export const thisWeek = (now = new Date()): string => mondayOf(dayOf(now))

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

export const beganText = ({ from, first }: Pick<Week, 'from' | 'first'>): string | null => first && mondayOf(first) === from ? `Counting started ${dateText(new Date(first))}` : null

export const noneText = (unit: Words['unit'], from: string, current: string): string =>
  from === current ? `No ${unit}s this week` : `No ${unit}s in the week of ${dateText(new Date(from))}`

export function weeksSince(first: string | null, current: string): string[] {
  const oldest = first ? Date.parse(mondayOf(first)) : Infinity
  const weeks = [current]
  for (let at = Date.parse(current) - 7 * DAY; at >= oldest; at -= 7 * DAY) weeks.push(iso(at))
  return weeks
}

const isCounted = ({ model, requests, notCounted }: Count): boolean => requests === undefined ? model !== null : requests !== notCounted

function sumOf(id: string, name: string, totals: readonly Count[]): TokenRow {
  const row: TokenRow = { id, name, requests: 0, notCounted: 0, numbers: null }
  for (const total of totals) {
    const { requests = 0, notCounted, fresh, cached, written, output } = total
    row.requests += requests
    row.notCounted += notCounted
    if (!isCounted(total)) continue
    const sum = row.numbers ?? { total: 0, fresh: 0, cached: 0, written: 0, output: 0 }
    row.numbers = { total: sum.total + fresh + cached + written + output, fresh: sum.fresh + fresh, cached: sum.cached + cached, written: sum.written + written, output: sum.output + output }
  }
  return row
}

const size = ({ numbers }: TokenRow): number => numbers?.total ?? -1

export function tokenTable({ rows, callers = [], accounts = [], hubs = [] }: Week, by: Grouping): TokenTable {
  const former = new Set(callers.filter(caller => caller.former && rows.some(row => row.caller === caller.id)).map(({ id }) => id))
  const formerName = former.size === 1 ? 'A former teammate' : 'Former teammates'
  const read: Record<Grouping, (row: Week['rows'][number]) => [string, string]> = {
    day: ({ day }) => [day, dayText(day)],
    computer: ({ caller = REST }) => former.has(caller) ? [FORMER, formerName] : [caller, caller === REST ? 'Other computers' : callers.find(({ id }) => id === caller)?.name ?? 'Unnamed computer'],
    account: ({ account = REST }) => [account, account === REST ? 'Other accounts' : accounts.find(({ id }) => id === account)?.name ?? 'Unnamed account'],
    model: ({ model }) => [model ?? '', model === REST ? 'Other models' : model || 'Model not named'],
    tool: ({ kind }) => kind === null ? ['own', 'Your own tools'] : ['legan', 'Legan’s jobs'],
    work: ({ work = '' }) => [work, work],
    hub: ({ hub = '' }) => [hub, capital(`${hubs.find(({ id }) => id === hub)?.name ?? 'another person'}’s hub`)],
  }
  const groups = new Map<string, { name: string; totals: Count[] }>()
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
    ownTools: rows.reduce((sum, { kind, requests = 0 }) => kind === null ? sum + requests : sum, 0),
  }
}

export const countText = (n: number, unit: Words['unit']): string => `${figure(n)} ${unit}${n === 1 ? '' : 's'}`

export const requestCount = (n: number): string => countText(n, 'request')

export function weekLine(week: Pick<Week, 'first' | 'rows'>): string {
  if (!week.first) return ''
  const requests = week.rows.reduce((sum, row) => sum + (row.requests ?? 0), 0)
  return requests ? `${requestCount(requests)} this week.` : 'No requests this week.'
}
