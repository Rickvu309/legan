import type { Person } from '../../../../shared/index.ts'

export type Invited = { id: string; address: string; role: 'Admin' | 'Member'; factory?: boolean; ends: string }

export type MemberRow = {
  id: string
  name: string
  email: string
  username: string
  role: string
  factory: 'Always on' | 'On' | 'Off' | null
  teams: number | null
  joined: string
  revision?: number | undefined
  person?: Person
  invited?: Invited
}

export type MemberView = { search: string; roles: string[]; factory: string[]; sort: { key: string; dir: 'asc' | 'desc' } }

export const FIRST_VIEW: MemberView = { search: '', roles: [], factory: [], sort: { key: 'name', dir: 'asc' } }

const byText = new Intl.Collator('vi', { numeric: true }).compare
const ROLES = ['Owner', 'Admin', 'Member', 'Guest']

export const factoryOf = (role: string, given: boolean | undefined): MemberRow['factory'] =>
  role === 'Owner' || role === 'Admin' ? 'Always on' : role === 'Member' ? (given ? 'On' : 'Off') : null

const dayOf = (text: string) => Date.parse(text) || 0

const ORDERS: Record<string, (a: MemberRow, b: MemberRow) => number> = {
  role: (a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role),
  factory: (a, b) => byText(a.factory ?? '', b.factory ?? ''),
  teams: (a, b) => (a.teams ?? 0) - (b.teams ?? 0),
  joined: (a, b) => dayOf(a.joined) - dayOf(b.joined),
}

const has = (chosen: string[], value: string | null) => !chosen.length || (value !== null && chosen.includes(value))

export const hasFactory = (row: MemberRow): string => row.factory === 'Off' || row.factory === null ? 'off' : 'on'

export function arrangeMembers(rows: readonly MemberRow[], { search, roles, factory, sort }: MemberView, finds: (text: string) => boolean): MemberRow[] {
  const turn = sort.dir === 'desc' ? -1 : 1
  return rows
    .filter(row => has(roles, row.role) && has(factory, hasFactory(row)) && (!search.trim() || [row.name, row.email, row.username].some(finds)))
    .toSorted((a, b) => (ORDERS[sort.key]?.(a, b) ?? 0) * turn || byText(a.name, b.name) * (sort.key === 'name' ? turn : 1))
}
