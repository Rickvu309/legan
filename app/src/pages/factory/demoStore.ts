import type { Blueprint, Requirement, SpecPin, SpecRevision, SpecRevisionContent } from '../../../../shared/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getState, insert, patch } from '../../lib/store.ts'
import { markOf } from './kit/spec.ts'
import { nowISO } from './kit/clock.ts'

export const refusal = (status: number, code: string, message: string): ApiError => new ApiError({ status, code, message })

export const missing = (): ApiError => refusal(404, 'not_found', 'Nothing is here.')

export const nextKey = (prefix: string, records: readonly { key: string }[] = []): string => `${prefix}-${Math.max(0, ...records.map(r => Number(r.key.split('-')[1]) || 0)) + 1}`

export function freeze(kind: SpecRevision['kind'], record: Requirement | Blueprint, pins: SpecPin[], cause: SpecRevision['cause'] = 'approved'): number {
  const mark = markOf(record)
  const kept = (getState().factoryRevisions ?? []).filter(r => r.of === record.id).toSorted((a, b) => b.n - a.n)[0]
  if (kept?.mark === mark && JSON.stringify(kept.requirements) === JSON.stringify(pins)) return kept.n
  const n = (kept?.n ?? 0) + 1
  const revision: SpecRevisionContent = {
    id: `${record.id}:${n}`, kind, of: record.id, key: record.key, project: record.project, n, title: record.title, body: record.body,
    criteria: 'criteria' in record ? record.criteria : [], requirements: pins, mark, at: nowISO(), by: getState().session.me, cause,
  }
  insert('factoryRevisions', revision)
  patch(kind === 'requirement' ? 'requirements' : 'blueprints', record.id, { revision: n, revisionMark: mark })
  return n
}
