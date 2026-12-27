import type { Hub, HubLimit } from '../../../../shared/index.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { whenText } from '../../lib/when.ts'
import { figure } from './hubTokens.ts'

type Guest = NonNullable<Hub['guests']>[number]

type HubState = 'online' | 'off' | 'offline'

export type Draft = { tokens: string; per: 'day' | 'week'; requests: string }

export type DraftErrors = { tokens?: string; requests?: string }

const MOST = 1e15
const WHOLE = /^(\d+|\d{1,3}(?:([, \u00a0\u202f])\d{3})(?:\2\d{3})*)$/

const many = (n: number, one: string): string => `${figure(n)} ${one}${n === 1 ? '' : 's'}`

export const limitWords = ({ tokens, requests }: HubLimit): string =>
  [tokens && `${many(tokens.max, 'token')} a ${tokens.per}`, requests && `${many(requests, 'request')} at once`].filter(Boolean).join(' and ')

const isPast = (at: string, now: Date): boolean => Date.parse(at) <= now.getTime()

export const isReached = ({ reached, used, removed }: Guest, now: Date): boolean => !removed && reached && (!used || !isPast(used.until, now))

export const isUncounted = ({ limit, used }: Guest): boolean => !!limit?.tokens && !used

function usedLine(guest: Guest, tokens: NonNullable<HubLimit['tokens']>, hub: string, now: Date): string {
  const { used } = guest
  if (!used) return `The hub can’t count tokens now, so it takes no new requests from them. On ${hub}, make sure that the disk has room, then run ${leganCommand('hub off')} and ${leganCommand('hub on')}.`
  const when = whenText(used.until, { mid: true, now })
  if (isPast(used.until, now)) return `The count started again ${when}. The hub hasn’t said yet what they used since then.`
  const share = `Used ${figure(used.tokens)} of ${many(tokens.max, 'token')} ${tokens.per === 'day' ? 'today' : 'this week'}.`
  return guest.reached ? `${share} Limit reached until ${when}.` : `${share} The count starts again ${when}.`
}

const APPLIES: Record<HubState, (hub: string) => string> = {
  online: () => 'It applies as soon as the hub hears from Legan.',
  off: () => 'The hub is off. It applies when the hub is on again.',
  offline: hub => `Waiting for ${hub} to come back. Until then, nothing changes.`,
}

export function limitLines(guest: Guest, hub: { name: string; state: HubState }, now: Date): string[] {
  const { limit, wanted } = guest
  const current = limit ? [`Limit: ${limitWords(limit)}.`, ...(limit.tokens ? [usedLine(guest, limit.tokens, hub.name, now)] : [])] : []
  if (wanted) return [...current, `${wanted.limit ? `New limit: ${limitWords(wanted.limit)}.` : 'The limit ends.'} ${APPLIES[hub.state](hub.name)}`]
  return current
}

export const draftOf = (limit: HubLimit | null): Draft => ({
  tokens: limit?.tokens ? figure(limit.tokens.max) : '', per: limit?.tokens?.per ?? 'week', requests: limit?.requests ? figure(limit.requests) : '',
})

function wholeIn(text: string): number | null | 'wrong' {
  const said = text.trim()
  if (!said) return null
  const n = WHOLE.test(said) ? Number(said.replace(/\D/g, '')) : 0
  return n >= 1 && n <= MOST ? n : 'wrong'
}

const WRONG = 'Enter a whole number above 0, such as 2,000,000.'
const WRONG_REQUESTS = 'Enter a whole number above 0, such as 2.'

export function readDraft({ tokens, per, requests }: Draft): { limit: HubLimit | null; errors: null } | { errors: DraftErrors } {
  const [max, atOnce] = [wholeIn(tokens), wholeIn(requests)]
  if (max === 'wrong' || atOnce === 'wrong') return { errors: { ...(max === 'wrong' && { tokens: WRONG }), ...(atOnce === 'wrong' && { requests: WRONG_REQUESTS }) } }
  return { errors: null, limit: max || atOnce ? { tokens: max ? { max, per } : null, requests: atOnce } : null }
}

export const sameLimit = (a: HubLimit | null, b: HubLimit | null): boolean =>
  a?.tokens?.max === b?.tokens?.max && a?.tokens?.per === b?.tokens?.per && (a?.requests ?? null) === (b?.requests ?? null)
