import { stageIs } from '../kit/stages.ts'
import type { BlockerRef, OrderRow } from './row.ts'

type Waits = Pick<OrderRow, 'stage' | 'waitsFor'> & { order: Pick<OrderRow['order'], 'line'> }

export const blockersOf = ({ stage, order, waitsFor }: Waits): readonly BlockerRef[] => stageIs(stage, 'over') || order.line ? [] : waitsFor

export function waitingWords({ pull }: Pick<BlockerRef, 'pull'>): string | null {
  if (!pull) return null
  return pull.state === 'closed' ? `#${pull.number} was closed without being merged` : `Waiting for #${pull.number} to be merged`
}

export const blockerWords = ({ name, key, pull }: BlockerRef): string => [`${name || 'Untitled'} ${key}`, waitingWords({ pull })].filter(Boolean).join('. ')
