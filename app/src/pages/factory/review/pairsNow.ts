import { FACTORY_ACCESS_WORDS } from '../../../lib/presentation.ts'
import type { Computer, FitsUnknown, FitsWait, OrderFits, OtherFits, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { landedHead } from '../kit/landed.ts'
import { stageIs } from '../kit/stages.ts'
import { visibleText } from './changes/parse.ts'
import { fitsNow } from './fitsNow.ts'
import { listed } from '../press/words.ts'

export type PairFacts = { orders: readonly WorkOrder[]; attempts: readonly WorkAttempt[]; deliveries: readonly WorkDelivery[] }

type Open = { order: WorkOrder; attempt: WorkAttempt; head: string; moved: boolean }

export type OpenResults = ReadonlyMap<string, Open>

export function openIn({ orders, attempts, deliveries }: PairFacts): OpenResults {
  const attemptBy = new Map(attempts.map(one => [one.id, one]))
  const deliveryBy = new Map(deliveries.map(one => [one.id, one]))
  return new Map(orders.flatMap((order): [string, Open][] => {
    const attempt = attemptBy.get(order.acceptedAttempt ?? order.latestAttempt ?? '')
    const head = attempt?.evidence?.head
    if (!attempt || attempt.state !== 'done' || !head || head === attempt.evidence?.base || order.archivedAt || !stageIs(order.stage, 'openResult')) return []
    const delivery = deliveryBy.get(order.latestDelivery ?? '')
    const pull = delivery?.attempt === attempt.id ? delivery.pullRequest : null
    if (order.stage === 'changes_requested' && pull?.state !== 'open') return []
    const landed = pull && delivery ? landedHead(pull, delivery) : null
    return pull?.state === 'merged' ? [] : [[order.id, { order, attempt, head, moved: !!pull && pull.head !== landed }]]
  }))
}

const ownFits = ({ order: { fits }, attempt, head }: Open): OrderFits | null => fits?.attempt === attempt.id && fits.head === head ? fits : null

const isAbout = (pair: OtherFits, other: Open): boolean => pair.order === other.order.id && pair.attempt === other.attempt.id && pair.head === other.head && !other.moved

function conflictNames(own: Open, open: OpenResults, facts: PairFacts): string[] {
  const fits = ownFits(own)
  const hasMain = (fits?.main ?? own.attempt.evidence?.fits)?.answer === 'no'
  const main = hasMain ? fitsNow(own.attempt, own.order, facts, undefined) : null
  const others = own.moved ? [] : (fits?.others ?? []).flatMap(pair => {
    const other = open.get(pair.order)
    return pair.answer === 'no' && other && isAbout(pair, other) ? [other.order.key] : []
  })
  return [...(main?.fits.answer === 'no' && !main.note ? [visibleText(main.fits.branch)] : []), ...others]
}

export function conflictWords(order: WorkOrder, open: OpenResults, facts: PairFacts): string | null {
  const own = open.get(order.id)
  const [first, second, ...rest] = own ? conflictNames(own, open, facts) : []
  if (!first) return null
  return `Conflicts with ${first}${second ? ` and ${rest.length ? `${rest.length + 1} more` : second}` : ''}`
}

type Place = Pick<Computer, 'status' | 'pausedAt'> & Partial<Pick<Computer, 'notTaken' | 'updateCommand'>> | undefined
type Reason = { id: string; say: (keys: string, many: boolean) => string }

const UNKNOWN: Record<FitsUnknown, (machine: string) => string> = {
  not_fetched: () => 'Git gave no clear answer.',
  git_old: machine => `Comparing needs Git 2.38 or newer on ${machine}.`,
  too_slow: () => 'Comparing took too long.',
  history: machine => `The history that they share isn’t all on ${machine}.`,
  failed: () => 'Git gave no clear answer.',
  gone: machine => `A commit is no longer on ${machine}.`,
}

const notYet = (id: string, why: string): Reason => ({ id, say: keys => `Not compared with ${keys} yet.${why && ` ${why}`}` })
const cannot = (id: string, why: string): Reason => ({ id, say: keys => `Can’t compare with ${keys}. ${why}` })

const MOST_COMPARED = 20

const NO_MORE: Reason = { id: 'not_by_itself', say: keys => `Can’t compare with ${keys} any more.` }

const TOO_MANY = cannot('too_many', 'Legan compares only the 20 newest open results.')

type Wait = FitsWait | 'not_by_itself'

const WAIT: Record<Wait, ((machine: string, computer: Place) => Reason) | null> = {
  runner_outdated: (machine, computer) => notYet('runner_outdated', `Legan on ${machine} is too old. ${howItUpdates('compares', computer ?? null)}`),
  factory_access_lost: () => cannot('factory_access_lost', FACTORY_ACCESS_WORDS),
  machine_revoked: machine => cannot('machine_revoked', `${machine} was removed.`),
  shared_compare: null,
  not_by_itself: () => NO_MORE,
  too_many: null,
  branch_moved: null,
  not_fetched: null,
  failed: () => cannot('failed', 'Comparing failed.'),
}

const known = <K extends string>(words: Record<K, unknown>, word: string, other: K): K => Object.hasOwn(words, word) ? word as K : other

function reasonOf(own: Open, other: Open, pair: OtherFits | undefined, computer: Place, crowded: boolean): Reason {
  const { machine, machineName } = own.attempt.target
  const { target } = other.attempt
  if (own.moved) return cannot('own_moved', 'The pull request of this build has newer commits.')
  if (other.moved) return { id: 'moved', say: (keys, many) => `Can’t compare with ${keys}. ${many ? 'Their pull requests have' : 'Its pull request has'} newer commits.` }
  if (target.machine !== machine) return { id: `on:${target.machine}`, say: (keys, many) => `Can’t compare with ${keys}. ${many ? 'They were' : 'It was'} built on ${target.machineName}.` }
  const waits: (Wait | undefined)[] = [ownFits(own)?.wait, ownFits(other)?.wait]
  if (waits.includes('shared_compare')) return cannot('shared_compare', 'A shared computer doesn’t compare results.')
  if (pair?.answer === 'unknown') return { id: pair.why, say: keys => `Legan doesn’t know whether this conflicts with ${keys}. ${UNKNOWN[known(UNKNOWN, pair.why, 'failed')](machineName)}` }
  const wait = crowded && waits.includes('too_many') ? TOO_MANY : waits[0] && WAIT[known(WAIT, waits[0], 'failed')]?.(machineName, computer)
  if (wait) return wait
  if (waits[1] === 'not_by_itself') return NO_MORE
  if (computer?.pausedAt) return notYet('paused', `Legan compares when you resume ${machineName}.`)
  return computer?.status === 'offline' ? notYet('offline', `${machineName} is offline.`) : notYet('soon', '')
}

export type PairsNow = { fits: number; conflicts: { order: string; key: string; files: string[]; more: number }[]; left: string[] }

const byKey = new Intl.Collator('en', { numeric: true })

export function pairsNow(attempt: WorkAttempt, facts: PairFacts, computer: Place): PairsNow | null {
  const open = openIn(facts)
  const own = open.get(attempt.order)
  if (!own || own.attempt.id !== attempt.id) return null
  const others = [...open.values()].filter(one => one !== own && one.attempt.repository === attempt.repository).toSorted((a, b) => byKey.compare(a.order.key, b.order.key))
  const crowded = [own, ...others].filter(one => !one.moved && one.attempt.target.machine === attempt.target.machine).length > MOST_COMPARED
  const now: PairsNow = { fits: 0, conflicts: [], left: [] }
  const left = new Map<string, { say: Reason['say']; keys: string[] }>()
  for (const other of others) {
    const pair = own.moved ? undefined : ownFits(own)?.others?.find(one => isAbout(one, other))
    if (pair?.answer === 'yes') now.fits += 1
    else if (pair?.answer === 'no') now.conflicts.push({ order: other.order.id, key: other.order.key, files: pair.files, more: pair.more ?? 0 })
    else {
      const { id, say } = reasonOf(own, other, pair, computer, crowded)
      const group = left.get(id) ?? { say, keys: [] }
      left.set(id, group)
      group.keys.push(other.order.key)
    }
  }
  now.left = [...left.values()].map(({ say, keys }) => say(listed(keys), keys.length > 1))
  return others.length ? now : null
}
