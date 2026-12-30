import { useEffect, useRef, useState } from 'react'
import type { Blueprint, Requirement, SpecVersion } from '../../../../../shared/index.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { whenText } from '../kit/clock.ts'
import { markOf } from '../kit/spec.ts'

const EMPTY: SpecVersion[] = []

export type Spec = Blueprint | Requirement

export const specCollection = (record: Spec) => 'approved' in record ? 'blueprints' : 'requirements'

export const specText = (record: Spec) => ({ title: record.title, body: record.body, criteria: 'criteria' in record ? record.criteria : [] })

type Listing = { id: string; pages: SpecVersion[]; before: number | null; failed: boolean; busy: boolean }

export function useSpecVersions(record: Spec, initial?: number) {
  const collection = specCollection(record)
  const saved = useStore(s => s[collection]?.find(one => one.id === record.id))
  const mark = markOf(specText(saved ?? record))
  const [listing, setListing] = useState<Listing>({ id: record.id, pages: EMPTY, before: null, failed: false, busy: true })
  const { id } = record
  const key = JSON.stringify([id, mark, (saved ?? record).revision])
  const [ask, setAsk] = useState<{ key: string; before?: number; refresh?: number }>({ key })
  const searched = useRef<string | null>(null)
  if (ask.key !== key) setAsk({ key })
  useEffect(() => {
    if (ask.key !== key) return
    const controller = new AbortController()
    setListing(old => ({ id, pages: old.id === id ? old.pages : EMPTY, before: old.id === id ? old.before : null, busy: true, failed: false }))
    const wanted = searched.current === id ? undefined : initial
    async function read() {
      const api = factoryApi()
      const signal = controller.signal
      let page = await api.versions(id, { before: ask.before, signal })
      const versions = [...page.versions]
      while (wanted !== undefined && ask.before === undefined && page.before !== null && !signal.aborted && (versions.at(-1)?.n ?? Infinity) > wanted) {
        page = await api.versions(id, { before: page.before, signal })
        versions.push(...page.versions)
      }
      const refresh = ask.refresh
      const fresh = refresh !== undefined && page.before !== null && refresh < page.before
        ? await api.version(id, refresh, { signal }).catch(() => null) : null
      return { versions, before: page.before, fresh }
    }
    read().then(
      ({ versions, before, fresh }) => {
        if (controller.signal.aborted) return
        searched.current = id
        setListing(old => {
          const earliest = versions.at(-1)?.n
          const older = before !== null && earliest !== undefined ? old.pages.filter(v => v.n < earliest).map(v => fresh?.n === v.n ? fresh : v) : []
          const earlier = ask.before === undefined ? [] : old.pages.filter(v => v.n >= ask.before!)
          return {
            id, pages: [...earlier, ...versions, ...older],
            before: older.length ? old.before : before, busy: false, failed: false,
          }
        })
      },
      () => {
        if (!controller.signal.aborted) setListing(old => ({ ...old, busy: false, failed: true }))
      },
    )
    return () => controller.abort()
  }, [id, key, ask, initial])
  return {
    versions: listing.id === id ? listing.pages : EMPTY,
    failed: listing.failed,
    busy: listing.busy,
    more: listing.before !== null,
    next: () => { if (listing.before !== null) setAsk({ key, before: listing.before }) },
    retry: () => setAsk({ ...ask }),
    refresh: (n?: number) => setAsk({ key, ...(n === undefined ? {} : { refresh: n }) }),
  }
}

export function useHistoryPeople() {
  const me = useStore(s => s.session.me)
  const people = useDisplayPeople()
  const nameOf = (id: string) => people.find(p => p.id === id)?.name
  return { me, nameOf, person: (id: string) => id === me ? 'you' : nameOf(id) }
}

const versionNames = {
  suggestion: 'Legan’s suggestion',
  undo: 'Suggestion undone',
  restore: 'Restored',
  saved: 'Autosaved',
  before: 'Earlier text',
} satisfies Record<SpecVersion['reason'], string>

export const newestFirst = (a: { at: string; n: number; kind: string }, b: { at: string; n: number; kind: string }) =>
  b.at.localeCompare(a.at) || a.kind.localeCompare(b.kind) || b.n - a.n

type RevisionTime = { n: number; at: string }

export function versionRows(versions: readonly SpecVersion[], revisions: readonly RevisionTime[], person: (id: string) => string | undefined, time: (text: string) => string) {
  const byNumber = new Map(versions.map(v => [v.n, v]))
  const when = (at: string) => time(whenText(at))
  return versions.map(version => ({ ...version, name: versionNames[version.reason], note: versionNote(version, byNumber, revisions, person, when) }))
}

function versionNote(version: SpecVersion, versions: ReadonlyMap<number, SpecVersion>, revisions: readonly RevisionTime[], person: (id: string) => string | undefined, time: (at: string) => string): string {
  const at = time(version.at)
  if (version.reason === 'before') return `Kept before the change, ${at}`
  const by = person(version.by)
  if (version.reason === 'suggestion') return by && version.by !== 'legan' ? `Accepted by ${by}, ${at}` : `Accepted, ${at}`
  if (version.reason === 'restore') {
    const from = version.restoredFrom
    const source = from && ('version' in from ? versions.get(from.version) : revisions.find(r => r.n === from.revision))
    return [source ? `The text from ${time(source.at)}` : 'An earlier text', by, at].filter(Boolean).join(', ')
  }
  return by ? `${by}, ${at}` : at
}
