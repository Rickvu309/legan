import type { TestStatus } from '../../../../../shared/index.ts'
import { asKnown } from './model.ts'
import type { Shown } from './marks.tsx'

export const ORDER: readonly Shown[] = ['again', 'waiting', 'confirm', 'untested', 'failed', 'blocked', 'skipped', 'passed']

export const runResult = (status: TestStatus | undefined, toConfirm: boolean): Shown => status === undefined && toConfirm ? 'confirm' : asKnown(status)

type Row = { state: Shown }

export const byResult = (a: Row, b: Row): number => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)

export const resultGroups = <T extends Row>(rows: readonly T[]) =>
  ORDER.map(id => ({ id, rows: rows.filter(row => row.state === id) })).filter(group => group.rows.length)
