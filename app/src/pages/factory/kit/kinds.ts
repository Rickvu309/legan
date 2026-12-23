import type { FactoryRecordKind, SyncedRecords } from '../../../../../shared/index.ts'
import { modulePath, type ModuleId } from '../frame/paths.ts'
import { now as clockNow } from './clock.ts'

export type RecordKind = FactoryRecordKind

export type DraftCollection = 'requirements' | 'blueprints' | 'workOrders' | 'testCases' | 'testRuns' | 'feedback' | 'feedbackThemes'

export type DraftOf<C extends DraftCollection> = SyncedRecords[C]

type KindWords = { collection: DraftCollection; module: ModuleId; section?: string; path: string; name: string; plural: string }

export const KINDS: Record<RecordKind, KindWords> = {
  requirement: { collection: 'requirements', module: 'requirements', path: 'requirement', name: 'Requirement', plural: 'Requirements' },
  blueprint: { collection: 'blueprints', module: 'blueprints', path: 'blueprint', name: 'Blueprint', plural: 'Blueprints' },
  workOrder: { collection: 'workOrders', module: 'work-orders', path: 'work-order', name: 'Work order', plural: 'Work orders' },
  testCase: { collection: 'testCases', module: 'tests', path: 'test-case', name: 'Test case', plural: 'Test cases' },
  testRun: { collection: 'testRuns', module: 'tests', section: 'runs', path: 'test-run', name: 'Test run', plural: 'Test runs' },
  feedback: { collection: 'feedback', module: 'feedback', path: 'feedback', name: 'Feedback', plural: 'Feedback' },
  theme: { collection: 'feedbackThemes', module: 'feedback', section: 'themes', path: 'theme', name: 'Theme', plural: 'Themes' },
}

export const recordPath = (kind: RecordKind, key: string): string => `/${KINDS[kind].path}/${key}`

export const listPath = (kind: RecordKind, project: string): string => modulePath(project, KINDS[kind].module, KINDS[kind].section)

const MONTH_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const MONTH_DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

const CLEAR_WITHOUT_YEAR_MS = 300 * 86_400_000

export function dayText(iso: string | null | undefined, now: Date = clockNow()): string {
  const at = new Date(iso ?? NaN)
  if (Number.isNaN(at.getTime())) return ''
  return (Math.abs(now.getTime() - at.getTime()) < CLEAR_WITHOUT_YEAR_MS ? MONTH_DAY : MONTH_DAY_YEAR).format(at)
}

const keyNumber = (key: string): number => Number(key.split('-')[1]) || 0

export const byKey = (a: { key: string }, b: { key: string }): number => keyNumber(a.key) - keyNumber(b.key)
