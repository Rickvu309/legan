import { cutTitle } from '../../../lib/titles/titles.ts'
import type { DeckVersion, DocRevision, DocumentVersion, DocumentVersionReason } from '../../../../../shared/index.ts'

export type HistoryEntry = Pick<DocumentVersion, 'n' | 'applied' | 'restoredFrom' | 'kept' | 'unchecked' | 'agent'> & {
  author: string | null
  reason: DocumentVersionReason | 'edit'
} & ({ date: string; time: string } | { at: string; note: string } | { at: string; source: DocumentVersion })

type VersionRow = {
  n: number
  from?: number | undefined
  held?: number | undefined
  reason?: string | null
  kept?: boolean | null | undefined
  author?: string | null
  restoredFrom?: number | null | undefined
  applied?: boolean | null
  unchecked?: boolean | undefined
  note?: string
  time?: string
  at?: string
  date?: string
}

type Autosaved = Partial<VersionRow>

type Noted = Pick<VersionRow, 'reason' | 'restoredFrom' | 'unchecked'>

type NameOf = (id: string) => string | null | undefined

type RestoreEffect = { takesOut: number; bringsBack: number; rewrites: number; moves?: number; title?: boolean }

export const isAutosave = (v: Autosaved | null | undefined): boolean => v?.reason === 'saved' && v.kept === false

type Folded<V> = V & { from?: number | undefined; held?: number | undefined }

const dayOf = (v: Autosaved): string => (v.at ? new Date(v.at).toDateString() : v.date ?? '')

export function foldAutosaves<V extends Autosaved>(versions: readonly V[], opened: readonly (number | null)[] = []): readonly Folded<V>[] {
  const chosen = versions.findIndex(v => !isAutosave(v))
  const run = versions.slice(0, chosen === -1 ? versions.length : chosen)
  const days = [...Map.groupBy(run, dayOf).values()]
  return [...days.flatMap((day): readonly Folded<V>[] => (day.length === 1 || day.some(v => opened.includes(v.n!)) ? day : [{ ...day[0]!, from: day.at(-1)!.n, held: day.length }])), ...versions.slice(run.length)]
}

export const rowOf = <V extends Pick<VersionRow, 'n' | 'from'>>(rows: readonly V[], n: number | null): V | undefined => rows.find(v => n !== null && n <= v.n && n >= (v.from ?? v.n))

const storedNumber = ({ n, from = n }: Pick<VersionRow, 'n' | 'from'>): string => (from < n ? `versions ${from} to ${n}` : `version ${n}`)

export const versionName = (v: VersionRow, time?: string | null): string => (!isAutosave(v) ? `version ${v.n}` : time ? `the ${time} autosave` : 'the autosave')

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

export const localVersions = (revisions: readonly DocRevision[] | null | undefined) => (revisions ?? []).map(r => ({
  n: r.n,
  kept: r.kept,
  author: r.who ?? null,
  ...(r.agent && { agent: r.agent }),
  reason: r.reason ?? (r.who === 'legan' ? 'agent' : 'edit'),
  restoredFrom: r.restoredFrom ?? null,
  applied: r.applied ?? true,
  date: r.date,
  time: r.time ?? '',
} satisfies HistoryEntry))

const UNCHECKED = 'Check not finished'

export function versionNote(v: Noted): string {
  return [reasonNote(v), v.unchecked && UNCHECKED].filter(Boolean).join(', ')
}

function reasonNote(v: Noted): string {
  if (v.reason === 'restore') return v.restoredFrom ? `Restored version ${v.restoredFrom}` : 'Restored an earlier version'
  if (v.reason === 'conflict') return 'Not applied, edited elsewhere'
  if (v.reason === 'agent_not_applied') return 'Not applied, edited while Legan worked'
  return ''
}

export function authorName(author: string | null | undefined, me: string, nameOf: NameOf): string {
  if (author === 'legan') return 'Legan'
  if (author && author === me) return 'You'
  return author ? nameOf(author) || 'Former member' : ''
}

export const localDeckVersions = (versions: readonly DeckVersion[] | null | undefined) => (versions ?? []).map(v => {
  const restored = /^Restored version (\d+)$/.exec(v.note ?? '')
  return {
    n: v.n,
    at: v.at,
    author: v.by ?? null,
    reason: v.applied === false ? 'conflict' : restored ? 'restore' : v.by === 'legan' ? 'agent' : v.kept === false ? 'saved' : 'edit',
    kept: v.kept,
    restoredFrom: restored ? Number(restored[1]) : null,
    applied: v.applied !== false,
    note: restored || v.note === 'Saved by you' ? '' : v.note ?? '',
  } satisfies HistoryEntry
})

export function historyRow(v: VersionRow, { me, nameOf, autosaves }: { me: string; nameOf: NameOf; autosaves?: ReadonlySet<number | null | undefined> | undefined }) {
  if (isAutosave(v)) return { n: v.n, title: 'Autosaved', number: storedNumber(v), who: v.author === me ? '' : authorName(v.author, me, nameOf), note: v.held ? `Show all ${v.held}` : '' }
  const note = v.reason === 'restore' && autosaves?.has(v.restoredFrom) ? 'Restored an autosave' : versionNote(v) || v.note || ''
  return { n: v.n, title: `Version ${v.n}`, who: authorName(v.author, me, nameOf), note }
}

export function restoreSentence(name: string, { takesOut, bringsBack, rewrites, moves, title }: RestoreEffect, noun: string = 'block'): string {
  const blocks = (count: number) => `${count} ${noun}${count === 1 ? '' : 's'}`
  const parts = [
    title && 'changes the title',
    takesOut && `takes out ${blocks(takesOut)} you have now`,
    bringsBack && `brings back ${blocks(bringsBack)}`,
    rewrites && `rewrites ${blocks(rewrites)}`,
    moves && `moves ${blocks(moves)}`,
  ].filter((part): part is string => Boolean(part))
  if (!parts.length) return `${capital(name)} has the same text as the document now.`
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  return `Restoring ${name} ${list}.`
}

export const changedSentence = (name: string, previous?: string | false | null, isFirst = true): string =>
  previous ? `What ${name} changed from ${previous}.` : `${capital(name)} is the ${isFirst ? 'first version' : 'earliest version in this list'}.`

export const versionTitle = (v: VersionRow, time?: string | null): string => capital(versionName(v, time))

export const savedTitle = (version: object | null | undefined): string | undefined =>
  version && 'title' in version && typeof version.title === 'string' ? version.title.trim() || undefined : undefined

export function titleOnRestore(version: object | null | undefined, current: string): string {
  const title = savedTitle(version)
  return !title || title === current ? current : cutTitle(title).trim() || current
}
