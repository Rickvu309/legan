import type { SyncedRecords } from '../../../../../shared/index.ts'

export type RecordKind = 'requirement' | 'blueprint' | 'workOrder'

export type DraftCollection = 'requirements' | 'blueprints' | 'workOrders'

export type DraftOf<C extends DraftCollection> = SyncedRecords[C]

export type FactoryTabId = 'requirements' | 'blueprints' | 'work-orders'

type KindWords = { collection: DraftCollection; tab: FactoryTabId; path: string; name: string; plural: string }

export const KINDS: Record<RecordKind, KindWords> = {
  requirement: { collection: 'requirements', tab: 'requirements', path: 'requirement', name: 'Requirement', plural: 'Requirements' },
  blueprint: { collection: 'blueprints', tab: 'blueprints', path: 'blueprint', name: 'Blueprint', plural: 'Blueprints' },
  workOrder: { collection: 'workOrders', tab: 'work-orders', path: 'work-order', name: 'Work order', plural: 'Work orders' },
}

export const recordPath = (kind: RecordKind, key: string): string => `/${KINDS[kind].path}/${key}`

export const listPath = (kind: RecordKind, project: string): string => `/project/${project}?tab=${KINDS[kind].tab}`

const MONTH_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const MONTH_DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

const CLEAR_WITHOUT_YEAR_MS = 300 * 86_400_000

export function dayText(iso: string | null | undefined, now: Date = new Date()): string {
  const at = new Date(iso ?? NaN)
  if (Number.isNaN(at.getTime())) return ''
  return (Math.abs(now.getTime() - at.getTime()) < CLEAR_WITHOUT_YEAR_MS ? MONTH_DAY : MONTH_DAY_YEAR).format(at)
}

const keyNumber = (key: string): number => Number(key.split('-')[1]) || 0

export const byKey = (a: { key: string }, b: { key: string }): number => keyNumber(a.key) - keyNumber(b.key)
