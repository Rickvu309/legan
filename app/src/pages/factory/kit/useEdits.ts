import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { ApiError, currentSaveState, remote, useSaveState } from '../../../lib/remote/index.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { getState, patch, subscribe, useStore } from '../../../lib/store.ts'
import { standIn } from '../api.ts'
import { keepSpecChange } from '../demoStore.ts'
import { createEdits, editKey, type EditView, type Fields } from './edits.ts'
import { lateEdits } from './lateEdits.ts'
import { byKey, type DraftCollection, type DraftOf } from './kinds.ts'
import { tooLong } from './limits.ts'
import { nowISO } from './clock.ts'
import { NotSent } from './refusal.ts'

const CANNOT_SAVE = new Set(['starting', 'offline', 'signed-out', 'stopped'])

const inStore = (collection: DraftCollection, id: string): Fields | null => getState()[collection]?.find(r => r.id === id) ?? null

const edits = createEdits({
  server: (collection, id) => {
    const client = remote()
    return client ? client.copy(collection, id)?.data ?? null : inStore(collection, id)
  },
  write: (collection, id, fields) => {
    const client = remote()
    if (!client) {
      if (standIn.refusesEdits) return
      if (collection === 'blueprints' || collection === 'requirements') {
        const before = getState()[collection]?.find(one => one.id === id)
        if (before) keepSpecChange(before, { ...before, ...fields }, 'saved')
      }
    }
    const off = client?.onRefused((change, _reason, info) => { if (change.op === 'patch' && change.collection === collection && change.id === id) info.told = true })
    patch(collection, id, { ...fields, updatedAt: nowISO() })
    if (off) void client!.idle().finally(off)
  },
  settled: () => remote()?.idle() ?? new Promise(resolve => setTimeout(resolve, standIn.waitMs)),
  reachable: () => currentSaveState().online && !CANNOT_SAVE.has(remote()?.status ?? 'live') && standIn.reachable,
  keep: saveDraft,
  kept: () => getState().composerDrafts,
  problem: tooLong,
  later: (fn, ms) => {
    const timer = setTimeout(fn, ms)
    return () => clearTimeout(timer)
  },
})

const hasLate = lateEdits(edits)

export function useEditSaving(): void {
  useEffect(() => {
    const client = remote()
    let resumed = false
    const saveNow = () => {
      if (!resumed && (!client || client.status === 'live')) {
        resumed = true
        edits.resume()
      }
      edits.flushAll()
    }
    const onHidden = () => { if (document.visibilityState === 'hidden') edits.flushAll() }
    saveNow()
    const off = client?.onStatus(saveNow)
    const offLate = subscribe(() => { if (resumed && hasLate(getState().composerDrafts)) edits.resume() })
    window.addEventListener('online', saveNow)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      off?.()
      offLate()
      window.removeEventListener('online', saveNow)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [])
}

export function currentRecord<C extends DraftCollection>(collection: C, id: string): DraftOf<C> | undefined {
  const records = getState()[collection] as DraftOf<C>[] | undefined
  const record = records?.find(row => row.id === id)
  return record && { ...record, ...edits.view(collection, id).mine }
}

export const editRecord = (collection: DraftCollection, id: string, fields: Fields): void => edits.edit(collection, id, fields)

export async function recordSaved(collection: DraftCollection, id: string): Promise<void> {
  const state = await edits.saved(collection, id)
  if (state === 'saved') return
  if (state === 'waiting') throw new NotSent()
  throw new ApiError({ code: 'not_saved', message: 'Nothing happened, because your last edits aren’t saved. Save them first, then try again.', status: 409 })
}

export type Edits<C extends DraftCollection = DraftCollection> = {
  value: DraftOf<C>
  view: EditView
  busy: boolean
  edit(fields: Partial<DraftOf<C>>): void
  retry(): void
  saved(): Promise<void>
  keepMine(): void
  takeTheirs(): void
}

export function useEdits<C extends DraftCollection>(collection: C, record: DraftOf<C>): Edits<C> {
  const { id } = record
  const view = useSyncExternalStore(edits.subscribe, () => edits.view(collection, id))
  useEffect(() => () => edits.flush(collection, id), [collection, id])
  return useMemo(() => ({
    value: { ...record, ...view.mine },
    view,
    busy: Object.keys(view.mine).length > 0,
    edit: fields => edits.edit(collection, id, fields as Fields),
    retry: () => edits.flush(collection, id),
    saved: () => recordSaved(collection, id),
    keepMine: () => edits.keepMine(collection, id),
    takeTheirs: () => edits.takeTheirs(collection, id),
  }), [collection, id, record, view])
}

export type LeftText = { words: string; remove(): () => void }

const isGone = (collection: DraftCollection) => (id: string): boolean => remote()?.gone(collection, id) ?? !inStore(collection, id)

const onEditsOrStore = (fn: () => void) => {
  const offs = [edits.subscribe(fn), subscribe(fn)]
  return () => { for (const off of offs) off() }
}

export function useLeftText(collection: DraftCollection, key: string): LeftText | null {
  useSaveState()
  const read = useCallback(() => {
    const left = edits.leftAt(collection, key, isGone(collection))
    return left && JSON.stringify(left)
  }, [collection, key])
  const found = useSyncExternalStore(onEditsOrStore, read)
  return useMemo(() => {
    if (!found) return null
    const { id, words } = JSON.parse(found) as { id: string; words: string }
    return { words, remove: () => edits.drop(collection, id) }
  }, [collection, found])
}

export function useRecords<C extends DraftCollection>(collection: C, project?: string): DraftOf<C>[] {
  const records = useStore(s => s[collection]) as DraftOf<C>[] | undefined
  const unsaved = useSyncExternalStore(edits.subscribe, edits.unsaved)
  return useMemo(
    () => (records ?? [])
      .map(r => ({ ...r, ...unsaved.get(editKey(collection, r.id)) }))
      .filter(r => !r.archivedAt && (project === undefined || r.project === project))
      .toSorted(byKey),
    [records, unsaved, collection, project],
  )
}

export function useEvery<C extends DraftCollection>(collection: C, project: string): DraftOf<C>[] {
  const live = useRecords(collection, project)
  const saved = useStore(s => s[collection]) as DraftOf<C>[] | undefined
  return useMemo(() => {
    const ids = new Set(live.map(one => one.id))
    return [...live, ...(saved ?? []).filter(one => one.project === project && !ids.has(one.id)).map(one => ({ ...one, archivedAt: one.archivedAt ?? one.createdAt }))]
  }, [live, saved, project])
}
