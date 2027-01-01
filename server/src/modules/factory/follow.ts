import type { PullRequest, WorkAttempt, WorkDelivery } from '../../../../shared/index.ts'

export const landedHead = (pull: Pick<PullRequest, 'head' | 'pushed' | 'branch'>, delivery: Pick<WorkDelivery, 'head' | 'branch'>): string =>
  pull.pushed ?? (pull.branch !== delivery.branch ? pull.head : delivery.head)

export function followOnto(pull: PullRequest | null | undefined, delivery: Pick<WorkDelivery, 'state'> | null | undefined, attempt: Pick<WorkAttempt, 'onto'> | null | undefined): NonNullable<WorkAttempt['onto']> | null {
  if (pull?.state !== 'open' || !delivery) return null
  const onto = { number: pull.number, head: pull.head, ...(pull.target && { target: pull.target }) }
  if (delivery.state === 'delivered' || attempt?.onto?.number === onto.number) return onto
  return null
}

export const startsOn = (onto: NonNullable<WorkAttempt['onto']>, pull: Pick<PullRequest, 'number' | 'head' | 'target' | 'otherBranch'>): boolean =>
  onto.number === pull.number && onto.head === pull.head && (onto.target ? onto.target === pull.target : !pull.otherBranch)

export const followsPull = (pull: PullRequest | null | undefined, delivery: Pick<WorkDelivery, 'state'> | null | undefined, attempt: Pick<WorkAttempt, 'onto'> | null | undefined): boolean =>
  !!pull && pull.state !== 'open' && (delivery?.state === 'delivered' || attempt?.onto?.number === pull.number)

type Look = { seen_at: Date | string | null; run: string | null; misses: number }

export function stillReading(attempt: Pick<WorkAttempt, 'onto' | 'reason' | 'endedAt'> | null | undefined, delivery: Pick<WorkDelivery, 'reason' | 'pullRequest' | 'endedAt'> | null | undefined, pull: PullRequest | null | undefined, look: Look | null | undefined): boolean {
  const onto = attempt?.onto
  const moved = !!onto && !!pull && pull.number === onto.number && pull.head === onto.head && (attempt.reason === 'pull_request_moved' || (delivery?.reason === 'pull_request_moved' && delivery.pullRequest?.number === onto.number))
  if (!moved || !look) return false
  const failedAt = Date.parse((delivery?.reason === 'pull_request_moved' ? delivery.endedAt : attempt.endedAt) ?? '')
  const seen = look.seen_at instanceof Date ? look.seen_at.getTime() : typeof look.seen_at === 'string' ? Date.parse(look.seen_at) : NaN
  if (Number.isFinite(seen) && seen > failedAt) return false
  if (look.misses > 0) return false
  return !!look.run
}

export const reading = (number: number): string => `Pull request #${number} got new commits. Legan is reading them. Build again once it has.`
