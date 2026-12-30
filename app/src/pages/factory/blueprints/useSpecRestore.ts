import { useRef, useState } from 'react'
import type { SpecTextPlace } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { ApiError, newRequestId } from '../../../lib/remote/index.ts'
import { getState, subscribe } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import type { RestoreInput } from '../calls.ts'
import { NotSent } from '../kit/refusal.ts'
import { markOf, type DocContent } from '../kit/spec.ts'
import { currentRecord, recordSaved } from '../kit/useEdits.ts'
import { specCollection, specText, type Spec } from './specHistory.ts'

const CHANGED = 'The text changed just now. Read it again, then restore.'
const SAVING = 'Save your latest edits before restoring.'
const WAITING = 'The restored text hasn’t arrived yet. Try again.'

function untilText(read: () => Spec | undefined, mark: string): Promise<boolean> {
  const arrived = () => {
    const record = read()
    return record && markOf(specText(record)) === mark
  }
  if (arrived()) return Promise.resolve(true)
  return new Promise(resolve => {
    const done = (ok: boolean) => {
      clearTimeout(timer)
      off()
      resolve(ok)
    }
    const off = subscribe(() => { if (arrived()) done(true) })
    const timer = setTimeout(() => done(false), 4000)
  })
}

export function useSpecRestore(record: Spec, close: () => void) {
  const collection = specCollection(record)
  const { id } = record
  const working = useRef(false)
  const pending = useRef<{ input: RestoreInput; expected: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [conflict, setConflict] = useState<string | null>(null)
  const seen = markOf(record)
  const matching = (place: SpecTextPlace) => {
    const input = pending.current?.input
    return !!input && ('version' in place ? 'version' in input && input.version === place.version : 'revision' in input && input.revision === place.revision)
  }

  const run = async (place: SpecTextPlace, text: DocContent) => {
    if (working.current || record.archivedAt || conflict === seen) return
    working.current = true
    setBusy(true)
    setProblem('')
    try {
      await recordSaved(collection, id)
      const current = currentRecord(collection, id)
      if (current && current.archivedAt) {
        setProblem('Restore this record first.')
        return
      }
      if (!matching(place)) {
        if (!current || markOf(current) !== seen) {
          setProblem(CHANGED)
          return
        }
        pending.current = {
          input: { ...place, requestId: newRequestId(), mark: seen },
          expected: markOf({ ...text, title: text.title.trim() ? text.title : record.title }),
        }
      }
      const { input, expected } = pending.current!
      const { status, version } = await factoryApi().restoreSpec(id, input)
      if (status === 'restored' && !await untilText(() => getState()[collection]?.find(one => one.id === id), version?.mark ?? expected)) {
        setProblem(WAITING)
        return
      }
      pending.current = null
      close()
      toast('Version restored')
    } catch (error) {
      if (error instanceof NotSent || error instanceof ApiError && error.code === 'not_saved') {
        setProblem(SAVING)
      } else if (error instanceof ApiError && error.status === 409) {
        pending.current = null
        if (error.code === 'spec_changed') {
          setConflict(seen)
          setProblem(CHANGED)
        } else setProblem(error.message)
      } else if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        pending.current = null
        setProblem(error.message)
      } else setProblem('No answer from Legan. Try again.')
    } finally {
      setBusy(false)
      working.current = false
    }
  }
  return { busy, problem, blocked: conflict === seen, matching, run }
}
