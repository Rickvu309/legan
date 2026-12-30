import { useEffect, useRef, useState } from 'react'
import type { Blueprint, Requirement, SpecVersion, TextAuthor } from '../../../../../shared/index.ts'
import { byline } from '../../../lib/byline/byline.tsx'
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

export function useSpecVersions(record: Spec, dialog?: { initial: number | undefined }) {
  const paged = !!dialog
  const initial = dialog?.initial
  const collection = specCollection(record)
  const saved = useStore(s => s[collection]?.find(one => one.id === record.id))
  const mark = markOf(specText(saved ?? record))
  const [listing, setListing] = useState<Listing>({ id: record.id, pages: EMPTY, before: null, failed: false, busy: true })
  const { id } = record
  const key = JSON.stringify([id, mark, (saved ?? record).revision])
  const [ask, setAsk] = useState<{ key: string; before?: number }>({ key })
  const loaded = useRef<{ id: string; before: number | null } | null>(null)
  if (ask.key !== key) setAsk({ key })
  useEffect(() => {
    if (ask.key !== key) return
    const controller = new AbortController()
    setListing(old => ({ id, pages: old.id === id ? old.pages : EMPTY, before: old.id === id ? old.before : null, busy: true, failed: false }))
    const previous = loaded.current?.id === id ? loaded.current.before : undefined
    async function read() {
      const api = factoryApi()
      const signal = controller.signal
      let page = await api.versions(id, { before: ask.before, signal })
      const versions = [...page.versions]
      while (paged && ask.before === undefined && page.before !== null && !signal.aborted && (
        previous === null || (previous !== undefined ? page.before > previous : initial !== undefined && page.before > initial)
      )) {
        page = await api.versions(id, { before: page.before, signal })
        versions.push(...page.versions)
      }
      return { versions, before: page.before }
    }
    read().then(
      ({ versions, before }) => {
        if (controller.signal.aborted) return
        loaded.current = { id, before }
        setListing(old => ({
          id, pages: ask.before === undefined ? versions : [...old.pages, ...versions],
          before, busy: false, failed: false,
        }))
      },
      () => {
        if (!controller.signal.aborted) setListing(old => ({ ...old, busy: false, failed: true }))
      },
    )
    return () => controller.abort()
  }, [id, key, ask, initial, paged])
  return {
    versions: listing.id === id ? listing.pages : EMPTY,
    failed: listing.failed,
    busy: listing.busy,
    more: listing.before !== null,
    next: () => { if (listing.before !== null) setAsk({ key, before: listing.before }) },
    retry: () => setAsk({ ...ask }),
    refresh: () => setAsk({ key }),
  }
}

export function useHistoryPeople() {
  const me = useStore(s => s.session.me)
  const people = useDisplayPeople()
  const nameOf = (id: string) => people.find(p => p.id === id)?.name
  return { me, nameOf, person: (id: string) => id === me ? 'you' : nameOf(id) }
}

type PersonOf = (id: string) => string | undefined

export const actorOf = ({ by, agent }: Pick<SpecVersion, 'by' | 'agent'>, person: PersonOf) => agent ? byline(person(by) ?? 'someone who left', agent) : person(by)

export const authorWords = (textBy: TextAuthor, person: PersonOf) => `Text by ${actorOf(textBy, person)}${textBy.edited ? ', edited since' : ''}`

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

export function versionRows(versions: readonly SpecVersion[], revisions: readonly RevisionTime[], person: PersonOf, time: (text: string) => string) {
  const byNumber = new Map(versions.map(v => [v.n, v]))
  const when = (at: string) => time(whenText(at))
  return versions.map(version => ({ ...version, name: version.reason === 'suggestion' && version.agent ? 'Suggestion' : versionNames[version.reason], note: versionNote(version, byNumber, revisions, person, when) }))
}

function versionNote(version: SpecVersion, versions: ReadonlyMap<number, SpecVersion>, revisions: readonly RevisionTime[], person: PersonOf, time: (at: string) => string): string {
  const at = time(version.at)
  if (version.reason === 'before') return `${version.textBy ? `${authorWords(version.textBy, person)}. ` : ''}Kept before the change, ${at}`
  const by = actorOf(version, person)
  if (version.reason === 'suggestion') {
    const accepter = version.acceptedBy ? person(version.acceptedBy) ?? 'someone who left' : !version.agent && version.by !== 'legan' && by
    const how = [version.agent && `suggested by ${by}`, accepter ? `accepted by ${accepter}` : 'accepted'].filter(Boolean).join(', ')
    return `${how.charAt(0).toUpperCase()}${how.slice(1)}, ${at}`
  }
  if (version.reason === 'restore') {
    const from = version.restoredFrom
    const source = from && ('version' in from ? versions.get(from.version) : revisions.find(r => r.n === from.revision))
    return [source ? `The text from ${time(source.at)}` : 'An earlier text', by && `by ${by}`, at].filter(Boolean).join(', ')
  }
  return by ? `By ${by}, ${at}` : at
}
