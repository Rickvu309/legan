import type { Blueprint, Requirement, SpecPin, SpecRevision, SpecRevisionContent, SpecRestored, SpecTextPlace, SpecVersionContent, SpecVersionPage, SpecVersionReason } from '../../../../shared/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getState, insert, patch } from '../../lib/store.ts'
import { markOf } from './kit/spec.ts'
import { VERSION_CHANGED, type RestorePlace } from './calls.ts'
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

type Spec = Requirement | Blueprint

export const savedSpecs = new Map<string, SpecVersionContent[]>()

function textOf(record: Spec) {
  return { title: record.title, body: record.body, criteria: 'criteria' in record ? record.criteria : [] }
}

type KeptAt = { at?: string; restoredFrom?: SpecTextPlace | null; session?: string | null }

export function keepSpec(record: Spec, reason: SpecVersionReason, { at = nowISO(), restoredFrom = null, session = null }: KeptAt = {}): SpecVersionContent {
  const versions = savedSpecs.get(record.id) ?? []
  const text = textOf(record)
  const version = { ...text, n: (versions[0]?.n ?? 0) + 1, reason, by: reason === 'suggestion' ? 'legan' : getState().session.me, ...(reason === 'suggestion' && { acceptedBy: getState().session.me }), session, restoredFrom, revision: record.revision, openedAt: at, at, mark: markOf(text) }
  savedSpecs.set(record.id, [version, ...versions])
  return version
}

export function keepSpecChange(before: Spec, after: Spec, reason: Exclude<SpecVersionReason, 'before'>, restoredFrom: SpecTextPlace | null = null, session: string | null = null): SpecVersionContent | null {
  const mark = markOf(textOf(before))
  if (mark === markOf(textOf(after))) return null
  const recent = savedSpecs.get(before.id)?.[0]
  const revision = getState().factoryRevisions?.filter(r => r.of === before.id).reduce<SpecRevision | undefined>((best, r) => !best || r.n > best.n ? r : best, undefined)
  const frozen = revision && 'body' in revision ? markOf({ title: revision.title, body: revision.body, criteria: revision.criteria }) : null
  const at = nowISO()
  if (reason === 'saved' && recent?.reason === 'saved' && recent.mark === mark && recent.by === getState().session.me &&
    recent.revision === after.revision && Date.parse(at) - Date.parse(recent.openedAt) < 600_000) {
    const text = textOf(after)
    const next = { ...recent, ...text, mark: markOf(text), at }
    savedSpecs.set(after.id, [next, ...savedSpecs.get(after.id)!.slice(1)])
    return next
  }
  if (recent?.mark !== mark && frozen !== mark) keepSpec(before, 'before', { at })
  return keepSpec(after, reason, { at, restoredFrom, session })
}

export function specVersions(id: string, before = Infinity): SpecVersionPage {
  const revisions = getState().factoryRevisions ?? []
  const marks = new Set(revisions.filter(r => r.of === id && 'body' in r).map(r => markOf({ title: r.title, body: (r as SpecRevisionContent).body, criteria: r.criteria })))
  const rows = (savedSpecs.get(id) ?? []).filter(v => v.n < before && ((v.reason !== 'saved' && v.reason !== 'before') || !marks.has(v.mark)))
  const page = rows.slice(0, 50)
  const versions = page.map(({ body: _body, criteria: _criteria, ...row }) => row)
  return { versions, before: rows.length > 50 ? page[49]!.n : null }
}

export function restoreSpec(id: string, mark: string, place: RestorePlace): SpecRestored {
  const state = getState()
  const blueprint = state.blueprints?.find(one => one.id === id)
  const record = blueprint ?? state.requirements?.find(one => one.id === id)
  if (!record) throw missing()
  if (record.archivedAt) throw refusal(409, 'spec_archived', `${record.key} is archived. Restore it first.`)
  if (markOf(record) !== mark) throw refusal(409, 'spec_changed', 'The text changed just now. Read it again, then restore.')
  const kept = 'version' in place ? savedSpecs.get(id)?.find(v => v.n === place.version)
    : state.factoryRevisions?.find(v => v.of === id && v.n === place.revision) as SpecRevisionContent | undefined
  if (!kept) throw missing()
  if ('version' in place && kept.mark !== place.versionMark) throw refusal(409, 'spec_changed', VERSION_CHANGED)
  const text = { title: kept.title.trim() ? kept.title : record.title, body: kept.body ?? [], criteria: kept.criteria }
  if (markOf(text) === markOf(textOf(record))) return { status: 'unchanged', version: null }
  const after = { ...record, title: text.title, body: text.body, ...('criteria' in record && { criteria: text.criteria }) }
  const keptVersion = keepSpecChange(record, after, 'restore', 'version' in place ? { version: place.version } : place)
  patch(blueprint ? 'blueprints' : 'requirements', id, { ...after, updatedAt: nowISO() })
  if (!keptVersion) return { status: 'restored', version: null }
  const { body: _body, criteria: _criteria, ...version } = keptVersion
  return { status: 'restored', version }
}
