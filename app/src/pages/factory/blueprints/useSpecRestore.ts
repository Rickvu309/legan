import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '../../../design-system/index.ts'
import { ApiError, newRequestId } from '../../../lib/remote/index.ts'
import { getRoute, onRoute } from '../../../lib/router.ts'
import { getState, subscribe } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { VERSION_CHANGED, type RestoreInput, type RestorePlace } from '../calls.ts'
import { NotSent } from '../kit/refusal.ts'
import { markOf, type DocContent } from '../kit/spec.ts'
import { currentRecord, recordSaved } from '../kit/useEdits.ts'
import { specCollection, specText, type Spec } from './specHistory.ts'

const CHANGED = 'The text changed just now. Read it again, then restore.'
const SAVING = 'Save your latest edits before restoring.'

function untilText(read: () => Spec | undefined, mark: string, signal: AbortSignal): Promise<void> {
  const arrived = () => {
    const record = read()
    return record && markOf(specText(record)) === mark
  }
  if (signal.aborted || arrived()) return Promise.resolve()
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer)
      off()
      signal.removeEventListener('abort', done)
      resolve()
    }
    const off = subscribe(() => { if (arrived()) done() })
    const timer = setTimeout(done, 4000)
    signal.addEventListener('abort', done, { once: true })
  })
}

export function useSpecRestore(record: Spec, path: string, close: () => void, refresh: () => void) {
  const collection = specCollection(record)
  const { id } = record
  const working = useRef(false)
  const pending = useRef(new Map<string, RestoreInput>())
  const life = useRef<AbortController | null>(null)
  const dismiss = useCallback(() => { life.current?.abort(); close() }, [close])
  useEffect(() => {
    const controller = new AbortController()
    life.current = controller
    const leave = () => { if (getRoute().path !== path) dismiss() }
    const off = onRoute(leave)
    leave()
    return () => { off(); controller.abort() }
  }, [path, dismiss])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [conflict, setConflict] = useState<string | null>(null)
  const [stale, setStale] = useState<string | null>(null)
  const seen = markOf(record)
  const keyOf = (place: RestorePlace) => 'version' in place ? `v${place.version}:${place.versionMark}` : `r${place.revision}`

  const run = async (place: RestorePlace, text: DocContent) => {
    const signal = life.current?.signal
    const key = keyOf(place)
    const row = key.split(':')[0]!
    if (!signal || signal.aborted || working.current || record.archivedAt || conflict === seen || stale === key) return
    working.current = true
    setBusy(true)
    setProblem('')
    try {
      await recordSaved(collection, id)
      if (signal.aborted) return
      const current = currentRecord(collection, id)
      if (current?.archivedAt) {
        setProblem('Restore this record first.')
        return
      }
      let input = pending.current.get(row)
      if (!input) {
        if (!current || markOf(current) !== seen) {
          setProblem(CHANGED)
          return
        }
        input = { ...place, requestId: newRequestId(), mark: seen }
        pending.current.set(row, input)
      }
      const { status, version } = await factoryApi().restoreSpec(id, input)
      if (signal.aborted) return
      if (status === 'restored') {
        const expected = markOf({ ...text, title: text.title.trim() ? text.title : record.title })
        await untilText(() => getState()[collection]?.find(one => one.id === id), version?.mark ?? expected, signal)
      }
      if (signal.aborted) return
      dismiss()
      toast(status === 'unchanged' ? 'The text is already the same' : 'Version restored')
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof NotSent || error instanceof ApiError && error.code === 'not_saved') {
        setProblem(SAVING)
      } else if (error instanceof ApiError && error.status === 409) {
        pending.current.delete(row)
        if (error.code === 'spec_changed' && error.message === VERSION_CHANGED && 'version' in place) {
          setStale(key)
          setProblem(error.message)
          refresh()
        } else if (error.code === 'spec_changed') {
          setConflict(seen)
          setProblem(CHANGED)
        } else setProblem(error.message)
      } else if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        pending.current.delete(row)
        setProblem(error.message)
      } else setProblem('No answer from Legan. Try again.')
    } finally {
      working.current = false
      if (!signal.aborted) setBusy(false)
    }
  }
  return { busy, problem, blocked: (place: RestorePlace) => conflict === seen || stale === keyOf(place), matching: (place: RestorePlace) => pending.current.has(keyOf(place).split(':')[0]!), run, dismiss }
}
