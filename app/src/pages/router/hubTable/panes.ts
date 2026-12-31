import type { HubPowerAction } from '../../../../../shared/index.ts'
import { whenText } from '../../../lib/when.ts'
import { tokenTable, type Week } from '../hubTokens.ts'

export type Pane = { is: 'hub'; id: null } | { is: 'computer' | 'account'; id: string }

export function paneAt(open: string | undefined, hub: string): Pane | null {
  if (open === 'hub' || open === `computer:${hub}`) return { is: 'hub', id: null }
  const [, is, id] = /^(computer|account):(.+)$/.exec(open ?? '') ?? []
  return is && id ? { is: is as 'computer' | 'account', id } : null
}

export const openOf = ({ is, id }: Pane): string => id === null ? is : `${is}:${id}`

const DIALOGS = { counts: null, invite: null, on: 'hub_on', restart: 'hub_restart', off: 'hub_off' } as const satisfies Record<string, HubPowerAction | null>

export type Shows = keyof typeof DIALOGS

export function dialogAt(show: string | undefined, on: boolean, invites: boolean): Shows | null {
  if (!show || !Object.hasOwn(DIALOGS, show)) return null
  const at = show as Shows
  return at === 'invite' ? invites ? at : null : at === 'on' ? on ? null : at : at === 'restart' || at === 'off' ? on ? at : null : at
}

export const actionOf = (at: Shows): HubPowerAction | null => DIALOGS[at]

export const questionOf = (action: HubPowerAction): Shows => action === 'hub_on' ? 'on' : action === 'hub_restart' ? 'restart' : 'off'

export const isSame = (a: Pane | null, b: Pane | null): boolean => a?.is === b?.is && a?.id === b?.id

export type Share = { id: string; name: string; percent: string }

export type Used = { requests: number; tokens: number | null; notCounted: number; shares: Share[] }

const percentOf = (part: number, all: number): string => {
  const percent = part / all * 100
  return percent > 0 && percent < 1 ? 'Under 1%' : `${Math.round(percent)}%`
}

export function usedIn(week: Week, { is, id }: Pane): Used {
  const joins = new Set(week.callers?.filter(caller => caller.machine === id).map(caller => caller.id))
  const mine = is === 'hub' ? week.rows : week.rows.filter(({ account, caller }) => is === 'account' ? account === id : joins.has(caller ?? ''))
  const { rows, week: { requests, notCounted, numbers } } = tokenTable({ ...week, rows: mine }, is === 'computer' ? 'account' : 'computer')
  const tokens = numbers?.total ?? null
  return { requests, tokens, notCounted, shares: tokens ? rows.flatMap(row => row.numbers?.total ? [{ id: row.id, name: row.name, percent: percentOf(row.numbers.total, tokens) }] : []) : [] }
}

const DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const STAMPED = new RegExp(`^join_([${DIGITS}]{10})[${DIGITS}]{16}$`)

export function approvedOn(join: string | null, now: Date): string | null {
  const [, stamp] = STAMPED.exec(join ?? '') ?? []
  if (!stamp) return null
  const at = [...stamp].reduce((sum, digit) => sum * DIGITS.length + DIGITS.indexOf(digit), 0)
  return at > now.getTime() ? null : whenText(new Date(at).toISOString(), { day: true, now })
}
