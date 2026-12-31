import type { AccountOrder, AgentId, OrderAccount, OrderEntry, SourceState } from '../../../../shared/index.ts'

export type Named = { source: string | null; account?: string | undefined }

export type OrderRow = { key: string; entry: OrderEntry; account: OrderAccount | null }

export const isSame = (a: Named, b: Named): boolean => a.source === b.source && a.account === b.account

export type Clicked = { source: string; account?: string }

export const pickOf = ({ source, account }: Clicked, clicked: Clicked | null): Clicked & { pickedAccount?: true } =>
  ({ source, ...(account !== undefined && { account }), ...(clicked && isSame(clicked, { source, account }) && { pickedAccount: true }) })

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

const NOT_BY_ORDER: ReadonlySet<SourceState> = new Set(['agent_missing', 'agent_not_ready', 'agent_outdated', 'runner_outdated', 'windows', 'source_off', 'sources_off', 'source_removed'])

export type WaitsAt = Pick<OrderAccount, 'source' | 'label' | 'costs' | 'state'> & { account?: string }

export function heldAt({ agent, source, label }: { agent: AgentId; source: string | null; label: string | null }, order: AccountOrder, accounts: readonly OrderAccount[]): WaitsAt | null {
  const list = listFor(order, agent)
  const found = accounts.filter(one => one.agent === agent && one.source === source)
  if (!found.length) return null
  const named = found.length === 1 ? found : found.filter(one => one.label === label)
  const [one] = named
  if (named.length !== 1 || !one) return label === null ? null : { source: source!, label, costs: found.some(({ costs }) => costs), state: found.find(({ state }) => state === 'ready')?.state ?? found[0]!.state }
  return accountFor(list, one) && !needsYes(one, accountFor(list, one)) ? null : one
}

export function waitsForYes({ cause, agent, source, account }: Waits, order: AccountOrder, accounts: readonly OrderAccount[]): boolean {
  if (!agent) return false
  const list = listFor(order, agent)
  const lacks = (one: OrderAccount) => !NOT_BY_ORDER.has(one.state) && needsYes(one, accountFor(list, one))
  if (cause === 'source_gone') {
    const found = accounts.filter(one => one.agent === agent && one.source === source && (account === undefined || one.account === account))
    return found.some(one => lacks(one) || (!NOT_BY_ORDER.has(one.state) && !accountFor(list, one)))
  }
  return cause === 'agent_not_ready' && list.length > 0 && accounts.some(one => one.agent === agent && lacks(one))
}
