import type { Block, Blueprint, Requirement, SpecRevision } from '../../../../../shared/index.ts'
import { byId } from '../kit/byId.ts'
import { markOf, specState } from '../kit/spec.ts'

export const MAX_LINKS = 50

type Kept = Pick<SpecRevision, 'id' | 'mark'>

export type LinkedRequirement = {
  id: string
  record: Requirement | null
  revision: number | null
  changed: boolean
  words: string
}

export type BlueprintState = {
  state: 'draft' | 'approved' | 'edited'
  words: string
  linked: LinkedRequirement[]
  textChanged: boolean
  moved: LinkedRequirement[]
  next: number
  blocked: string | null
}

const textIn = (value: unknown): string => (typeof value === 'string' ? value : Array.isArray(value) ? value.map(textIn).join('') : '')

const written = (block: Block): boolean =>
  !!textIn(['text' in block && block.text, 'rows' in block && block.rows, 'ref' in block && block.ref]).trim()

const linksOf = (blueprint: Blueprint): string[] => (Array.isArray(blueprint.requirements) ? [...new Set(blueprint.requirements)] : [])

function link(blueprint: Blueprint, id: string, requirements: readonly Requirement[], revisions: readonly Kept[]): LinkedRequirement {
  const record = byId(requirements).get(id) ?? null
  const { approved } = blueprint
  const revision = approved?.requirements.find(pin => pin.id === id)?.revision ?? null
  if (!record) return { id, record, revision, changed: revision !== null, words: 'Not found' }
  if (record.archivedAt) return { id, record, revision, changed: false, words: 'Archived' }
  if (revision !== null) {
    const changed = byId(revisions).get(`${id}:${revision}`)?.mark !== markOf(record)
    return { id, record, revision, changed, words: changed ? `Edited since revision ${revision}` : `Revision ${revision}` }
  }
  return { id, record, revision, changed: false, words: approved ? `Added since revision ${approved.revision}` : specState(record, revisions).words }
}

function whyNot(blueprint: Blueprint, linked: readonly LinkedRequirement[]): string | null {
  if (!blueprint.title.trim()) return 'Give it a title first.'
  if (!linked.length) return 'Link a requirement first.'
  if (linked.some(r => !r.record)) return 'A linked requirement is gone. Remove the link first.'
  const archived = linked.find(r => r.record?.archivedAt)
  if (archived) return `${archived.record!.key} is archived. Remove the link first.`
  if (!(blueprint.body ?? []).some(written)) return 'Write how it will be built first.'
  const bare = linked.find(r => !(r.record!.criteria ?? []).some(c => c.text.trim()))
  return bare ? `${bare.record!.key} has no acceptance criteria yet.` : null
}

export function blueprintState(blueprint: Blueprint, requirements: readonly Requirement[], revisions: readonly Kept[]): BlueprintState {
  const linked = linksOf(blueprint).map(id => link(blueprint, id, requirements, revisions))
  const textChanged = !!blueprint.approved && specState(blueprint, revisions).state === 'edited'
  const moved = linked.filter(r => r.changed)
  const state = !blueprint.approved ? 'draft' : textChanged || moved.length ? 'edited' : 'approved'
  return {
    state,
    words: state === 'draft' ? 'Draft' : state === 'approved' ? 'Approved' : `Edited since revision ${blueprint.approved!.revision}`,
    linked, textChanged, moved,
    next: (blueprint.revision ?? 0) + 1,
    blocked: whyNot(blueprint, linked),
  }
}

export const marksOf = (blueprint: Blueprint, linked: readonly LinkedRequirement[]): Record<string, string> =>
  Object.fromEntries([[blueprint.id, markOf(blueprint)], ...linked.flatMap(r => (r.record ? [[r.id, markOf(r.record)]] : []))])

export function toggleLink(blueprint: Blueprint, id: string, requirements: readonly Requirement[]): string[] {
  const now = linksOf(blueprint)
  const next = now.includes(id) ? now.filter(one => one !== id) : [...now, id]
  const order = (one: string) => Number(requirements.find(r => r.id === one)?.key.split('-')[1] ?? Infinity)
  return next.toSorted((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0))
}

export const listWords = (keys: readonly string[]): string =>
  keys.length < 3 ? keys.join(' and ') : `${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}`

export function changedSentence({ textChanged, moved }: BlueprintState, approvedRevision: number): string {
  if (!moved.length) return `Work orders keep using revision ${approvedRevision} until you approve again.`
  const names = listWords(moved.map(r => r.record?.key ?? 'A linked requirement'))
  return `${names} ${textChanged ? 'also ' : ''}changed since you approved this. Work orders keep using the approved revisions until you approve again.`
}

export function freezesSentence(linked: readonly LinkedRequirement[]): string {
  const keys = linked.flatMap(r => (r.record ? [r.record.key] : []))
  return `Freezes ${listWords(['this blueprint', ...(keys.length > 3 ? [`its ${keys.length} requirements`] : keys)])} as they are now.`
}
