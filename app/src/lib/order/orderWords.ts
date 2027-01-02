import type { AgentId, ByOrder, OrderAccount, SourceState } from '../../../../shared/index.ts'
import { AGENT_NAME } from '../agent/agentSession.ts'
import { untilText } from '../when.ts'
import { keyFor, needsYes, restOf, type Named, type OrderRow } from './order.ts'

function atText(value: string, now: Date): string {
  const text = untilText(value, now)
  return /^\d/.test(text) ? `at ${text}` : text.replace(/^(?=[A-Z])/, 'on ')
}

const list = new Intl.ListFormat('en-GB', { type: 'conjunction' })

export const orderTitle = (agent: AgentId): string => `Order of accounts for ${AGENT_NAME[agent]}`

export const CHANGE_ORDER = 'Change order'

export const NEVER_MOVED = 'Running work, work you sent to an account yourself and builds that wait are never moved.'

const atStart = (name: string): string => name.replace(/^the /, 'The ')

export const costLine = (name: string): string => `${atStart(name)} costs money for each use.`

export const staysLine = (name: string): string => `This conversation goes on at ${name}, also with its next messages. Your order doesn’t change.`

export function namesOf(accounts: readonly OrderAccount[]): Map<string, string> {
  return new Map(accounts.map(one => {
    const twins = accounts.filter(({ agent, label }) => agent === one.agent && label === one.label)
    const place = one.computers.join(', ')
    const apart = place && twins.every(other => other === one || other.computers.join(', ') !== place)
    return [keyFor(one), twins.length === 1 ? one.label : apart ? `${one.label} on ${place}` : `${one.label} (${twins.indexOf(one) + 1})`]
  }))
}

export const nameIn = (names: ReadonlyMap<string, string>, one: Named): string | null => names.get(keyFor(one)) ?? null

const STATES: Partial<Record<SourceState, string>> = {
  offline: 'Its computer is offline', paused: 'Its computer is paused', signed_out: 'Signed out', expired: 'Signed out', changed: 'Signed out', disconnected: 'Disconnected',
  hub_off: 'The hub is off', source_off: 'Off', sources_off: 'Off', source_removed: 'Removed', key_refused: 'Key refused',
}

const signedOut = (name: string): Wait => [`${name} is signed out`, 'you sign in again']
const off = (name: string): Wait => [`${name} is off`, 'you turn it on']

type Wait = [is: string, until: string]

const WAITS: Partial<Record<SourceState, (name: string) => Wait>> = {
  offline: name => [`The computer of ${name} is offline`, 'it’s on again'],
  paused: name => [`The computer of ${name} is paused`, 'you resume it'],
  signed_out: signedOut, expired: signedOut, changed: signedOut,
  disconnected: name => [`${name} is disconnected`, 'you connect it again'],
  hub_off: name => [name.startsWith('the hub ') ? `${name} is off` : `The hub of ${name} is off`, 'it’s on again'],
  source_off: off, sources_off: off,
  key_refused: name => [`The key of ${name} was refused`, 'you change it'],
}

const KEYLESS = { hub: 'Local model', address: 'Own address', account: 'Account' }

const kindOf = ({ source, account, costs }: OrderAccount): string => {
  const at = account !== undefined ? 'hub' : source.startsWith('asrc_') ? 'address' : 'account'
  return !costs ? KEYLESS[at] : at === 'account' ? 'Sign-in that costs money for each use' : 'Key'
}

export function kindLine(account: OrderAccount, hub: string | null): string {
  if (account.account !== undefined) return hub ? `${kindOf(account)} in the hub on ${hub}` : `${kindOf(account)} in your hub`
  return account.computers.length ? `${kindOf(account)} on ${list.format(account.computers)}` : kindOf(account)
}

export function stateLine(account: OrderAccount, now: Date): string | null {
  const rests = restOf(account, now)
  if (rests) return `Rests until ${untilText(rests, now)}`
  return account.state === 'ready' ? null : `${STATES[account.state] ?? 'Not ready'}. Its work waits until it’s ready.`
}

export const GONE = 'This account isn’t on any of your computers now, so Legan skips it.'

export function noteOf({ entry, account }: OrderRow, { last, name }: { last: boolean; name: string }): { text: string; asks: boolean } | null {
  if (!account) return { text: GONE, asks: false }
  if (needsYes(account, entry)) return { text: `${entry.paid ? 'The key was changed.' : 'You haven’t said yes to its cost.'} Legan skips it until you say yes to the cost${entry.paid ? ' again' : ''}.`, asks: true }
  return account.costs && !last ? { text: `${name} has no limit that Legan knows of, so the accounts after it are used only if it’s removed.`, asks: false } : null
}

export const yesTo = (name: string) => ({
  title: `Use ${name} when others are at their limit?`,
  body: `${costLine(name)} Legan uses it without asking again when the accounts before it have reached their limits.`,
})

export const movedLine = (name: string, at: number, of: number): string => `${name} is now ${at + 1} of ${of}.`

export function waitsLine(name: string, state: SourceState): string | null {
  const [is, until] = state === 'ready' ? [] : WAITS[state]?.(name) ?? [`${name} isn’t ready`, 'it is']
  return is ? `${atStart(is)}, so work waits there until ${until}.` : null
}

export function goesInOrder(rows: readonly OrderRow[], names: ReadonlyMap<string, string>): string | null {
  const said = (skipped: boolean) => rows.flatMap(({ entry, account }) => account && needsYes(account, entry) === skipped ? nameIn(names, entry) ?? [] : [])
  const [used, skipped] = [said(false), said(true)]
  return [used.length && `${used.join(', then ')}.`, skipped.length && `Legan skips ${list.format(skipped)} until you say yes to the cost.`].filter(Boolean).join(' ') || null
}

type Limit = { name: string; rests: boolean; costs: boolean; inOrder: boolean; skipped: string | null; any: boolean; next: { name: string; state: SourceState } | null }

export function atLimitLine(agent: AgentId, { name, rests, costs, inOrder, skipped, any, next }: Limit): string {
  if (skipped) return skipped
  if (costs) return inOrder ? `${name} is used when the accounts before it in your order have reached their limits.` : `${name} isn’t in your order, so Legan doesn’t use it when another account reaches its limit.`
  if (!any) return rests ? `New work waits until ${name} is back.` : `When ${name} reaches its limit, new work waits until it’s back.`
  if (!inOrder) return `${name} isn’t in your order, so its work waits here.`
  const work = `new work for ${AGENT_NAME[agent]}`
  const waits = next && waitsLine(next.name, next.state)
  const then = waits ? ` ${waits}` : ''
  if (rests) return next ? `N${work.slice(1)} goes to ${next.name} until ${name} is back.${then}` : 'No other account in your order can take new work now, so it waits until the first one is back.'
  return next ? `When ${name} reaches its limit, ${work} goes to ${next.name} until it’s back.${then}` : `When ${name} reaches its limit, ${work} waits, because no other account in your order can take it.`
}

export function skippedLine({ skipped }: ByOrder, next: string | null, names: ReadonlyMap<string, string>, now: Date): string | null {
  if (!skipped.length || !next) return null
  const rests = skipped.every(({ until }) => Date.parse(until) > now.getTime())
  const said = skipped.map((one, i) => {
    const name = nameIn(names, one) ?? (i ? 'an account that you removed' : 'An account that you removed')
    const verb = rests ? i ? '' : ' rests' : i ? '' : ' had reached its limit'
    return Number.isNaN(Date.parse(one.until)) ? `${name}${verb}` : `${name}${verb} until ${untilText(one.until, now)}`
  })
  return `${list.format(said)}, and ${next} ${rests ? 'is' : 'was'} next in your order.`
}

export const allRestLine = (agent: string, until: string, now: Date, model?: string, { several = false, unpaid, others = false }: { several?: boolean; unpaid?: string | undefined; others?: boolean | undefined } = {}): string => model && unpaid
  ? `“${unpaid}” in your order has ${model}, but you haven’t said yes to its cost. The work begins when you say yes to it, or when ${several ? 'the first account with this model' : 'this account'} is back from its limit, ${atText(until, now)}. Edit the message to choose another model.`
  : model && others
  ? `${several ? 'These accounts have reached their limits. The work begins when the first one is back' : 'This account has reached its limit. The work begins when it is back'}, ${atText(until, now)}. Edit the message to choose another model.`
  : model
  ? `${several ? `Every account in your order with ${model} has reached its limit. The work begins when the first one is back` : `No other account in your order has ${model}. The work begins when this account is back from its limit`}, ${atText(until, now)}. Edit the message to choose another model.`
  : `Every account in your order for ${agent} has reached its limit. The work begins when the first one is back, ${atText(until, now)}.`

export const goesOnLine = (agent: AgentId, name: string): string =>
  `This conversation goes on at ${name}. The text of your messages and Legan’s answers went along. What ${AGENT_NAME[agent]} had read and done in between did not.`
