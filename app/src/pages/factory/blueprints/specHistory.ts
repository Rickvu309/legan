import { useEffect, useState } from 'react'
import type { Blueprint, Requirement, SpecVersion } from '../../../../../shared/index.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { markOf } from '../kit/spec.ts'

const EMPTY: SpecVersion[] = []

export type Spec = Blueprint | Requirement

export const specCollection = (record: Spec) => 'approved' in record ? 'blueprints' : 'requirements'

export const specText = (record: Spec) => ({ title: record.title, body: record.body, criteria: 'criteria' in record ? record.criteria : [] })

type Listing = { pages: SpecVersion[]; before: number | null; failed: boolean; busy: boolean }

export function useSpecVersions(record: Spec, initial?: number) {
  const collection = specCollection(record)
  const saved = useStore(s => s[collection]?.find(one => one.id === record.id))
  const mark = markOf(specText(saved ?? record))
  const [listing, setListing] = useState<Listing>({ pages: EMPTY, before: null, failed: false, busy: true })
  const { id } = record
  const key = JSON.stringify([id, mark])
  const [ask, setAsk] = useState<{ key: string; before?: number }>({ key })
  if (ask.key !== key) setAsk({ key })
  useEffect(() => {
    if (ask.key !== key) return
    const controller = new AbortController()
    setListing(old => ({ ...old, busy: true, failed: false }))
    async function read() {
      const api = factoryApi()
      const signal = controller.signal
      let page = await api.versions(id, { before: ask.before, signal })
      const versions = [...page.versions]
      while (initial !== undefined && ask.before === undefined && page.before !== null && !signal.aborted && !versions.some(v => v.n === initial)) {
        page = await api.versions(id, { before: page.before, signal })
        versions.push(...page.versions)
      }
      return { versions, before: page.before }
    }
    read().then(
      ({ versions, before }) => {
        if (!controller.signal.aborted) setListing(old => ({
          pages: ask.before === undefined ? versions : [...old.pages, ...versions],
          before, busy: false, failed: false,
        }))
      },
      () => {
        if (!controller.signal.aborted) setListing(old => ({ ...old, busy: false, failed: true }))
      },
    )
    return () => controller.abort()
  }, [id, key, ask, initial])
  return {
    versions: listing.pages,
    failed: listing.failed,
    busy: listing.busy,
    more: listing.before !== null,
    next: () => { if (listing.before !== null) setAsk({ key, before: listing.before }) },
    retry: () => setAsk({ ...ask }),
  }
}

export function useHistoryPeople() {
  const me = useStore(s => s.session.me)
  const people = useDisplayPeople()
  return { me, nameOf: (id: string) => people.find(p => p.id === id)?.name }
}

export const versionNames = {
  suggestion: 'Legan’s suggestion',
  undo: 'Suggestion undone',
  restore: 'Restored',
  saved: 'Autosaved',
} satisfies Record<SpecVersion['reason'], string>
