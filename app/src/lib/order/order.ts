import type { AccountOrder, AgentId, OrderAccount, OrderEntry } from '../../../../shared/index.ts'

export type Named = { source: string | null; account?: string | undefined }

export type OrderRow = { key: string; entry: OrderEntry; account: OrderAccount | null }

export const isSame = (a: Named, b: Named): boolean => a.source === b.source && a.account === b.account

export const keyFor = ({ source, account }: Named): string => account === undefined ? `${source}` : `${source} ${account}`

export const accountFor = <T extends Named>(accounts: readonly T[], one: Named): T | null => accounts.find(account => isSame(account, one)) ?? null

export const listFor = (order: AccountOrder, agent: AgentId): readonly OrderEntry[] => order[agent] ?? []

export const needsYes = ({ costs, rev }: Pick<OrderAccount, 'costs' | 'rev'>, entry: Pick<OrderEntry, 'paid'> | null): boolean =>
  costs && (!entry?.paid || entry.paid.rev !== rev)

export const rowsOf = (list: readonly OrderEntry[], accounts: readonly OrderAccount[]): OrderRow[] =>
  list.map(entry => ({ key: keyFor(entry), entry, account: accountFor(accounts, entry) }))

export const notIn = (list: readonly OrderEntry[], agent: AgentId, accounts: readonly OrderAccount[]): OrderAccount[] =>
  accounts.filter(account => account.agent === agent && !accountFor(list, account))

export function withMoved(list: readonly OrderEntry[], key: string, to: number): OrderEntry[] {
  const from = list.findIndex(entry => keyFor(entry) === key)
  if (from < 0) return [...list]
  return list.toSpliced(from, 1).toSpliced(Math.max(0, Math.min(list.length - 1, to)), 0, list[from]!)
}

export const without = (list: readonly OrderEntry[], key: string): OrderEntry[] => list.filter(entry => keyFor(entry) !== key)

export function withAccount(list: readonly OrderEntry[], { source, account, costs, rev }: OrderAccount, at: Date): OrderEntry[] {
  const entry: OrderEntry = { source, ...(account !== undefined && { account }), ...(costs && { paid: { at: at.toISOString(), ...(rev !== undefined && { rev }) } }) }
  const place = list.findIndex(one => isSame(one, entry))
  return place < 0 ? [...list, entry] : list.with(place, entry)
}

const restsAt = ({ restsUntil }: OrderAccount, now: Date): boolean => !!restsUntil && Date.parse(restsUntil) > now.getTime()

export const restOf = (account: OrderAccount, now: Date): string | null => restsAt(account, now) ? account.restsUntil : null

export function nextFor(one: Named, list: readonly OrderEntry[], accounts: readonly OrderAccount[], now: Date): OrderAccount | null {
  return rowsOf(list, accounts).find(({ entry, account }) => account && !isSame(account, one) && !needsYes(account, entry) && !restsAt(account, now))?.account ?? null
}

type Waits = { cause: string | null | undefined; agent: AgentId | null | undefined; source: string | null | undefined; account?: string | undefined }

export function waitsForYes({ cause, agent, source, account }: Waits, order: AccountOrder, accounts: readonly OrderAccount[]): boolean {
  if (!agent) return false
  const list = listFor(order, agent)
  const lacks = (one: OrderAccount) => needsYes(one, accountFor(list, one))
  if (cause === 'source_gone') {
    const found = accounts.filter(one => one.agent === agent && one.source === source && (account === undefined || one.account === account))
    return found.some(one => !accountFor(list, one) || lacks(one))
  }
  return cause === 'agent_not_ready' && list.length > 0 && accounts.some(one => one.agent === agent && lacks(one))
}
