import { stageIs } from '../kit/stages.ts'
import type { BlockerRef, OrderRow } from './row.ts'

type Waits = Pick<OrderRow, 'stage' | 'waitsFor'> & { order: Pick<OrderRow['order'], 'line'> }

export const blockersOf = ({ stage, order, waitsFor }: Waits): readonly BlockerRef[] => stageIs(stage, 'over') || order.line ? [] : waitsFor

export function waitingWords({ pull, stopped }: Pick<BlockerRef, 'pull' | 'stopped'>): string | null {
  if (!pull) return null
  if (pull.state === 'merged' && pull.otherBranch) return `#${pull.number} was merged into ${pull.target}, outside the default branch`
  if (stopped) return `Legan stopped checking if #${pull.number} is merged`
  return pull.state === 'closed' ? `#${pull.number} was closed without being merged` : `Waiting for #${pull.number} to be merged`
}

export const blockerWords = ({ name, key, pull, stopped }: BlockerRef): string => [`${name || 'Untitled'} ${key}`, waitingWords({ pull, ...(stopped && { stopped }) })].filter(Boolean).join('. ')

export const buildWarning = (waitsFor?: readonly BlockerRef[]): string => {
  if (!waitsFor) return 'Check that the default branch contains the work you need before building.'
  if (waitsFor.some(one => one.pull?.state === 'merged' && one.pull.otherBranch)) return 'Legan can’t see a later merge into the default branch. Check that the default branch contains the work you need before building.'
  return 'The agent works from the repository as it is now, without that work.'
}

export const checksUntil = (endedAt: string | null): number => endedAt ? Date.parse(endedAt) + 14 * 86_400_000 : NaN

export function stoppedCheck(delivery: { endedAt: string | null; pullRequest: { state: string } | null; unseen?: { reason: string } }, now: number) {
  if (delivery.pullRequest?.state !== 'open') return null
  if (delivery.unseen?.reason === 'factory_access_lost') return 'factory_access_lost'
  if (delivery.unseen?.reason === 'machine_revoked') return 'removed'
  return now >= checksUntil(delivery.endedAt) ? 'expired' : null
}
