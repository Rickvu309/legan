import type { TestResult } from '../../../../../shared/index.ts'
import type { DraftKey } from '../kit/edits.ts'

export type Refusal = { code: string; message: string }

export type Unsent = { key: DraftKey; result: TestResult; refused: Refusal | null }

export type UnsentDoor = {
  kept(): Readonly<Record<string, string>>
  keep(key: DraftKey, text: string): void
  reachable(): boolean
  ready(run: string): Promise<unknown>
  send(result: TestResult): Promise<unknown>
  arrived(id: string): Promise<unknown>
  refused(one: Unsent): void
  later(fn: () => void, ms: number): () => void
}

const PREFIX = 'factory:result-unsent:'
export const TRY_AGAIN_MS = 10_000
const FINAL: ReadonlySet<number> = new Set([400, 413, 422])
const FINAL_CODES: ReadonlySet<string> = new Set(['run_ended', 'run_archived', 'result_exists'])

export const unsentKey = ({ run, case: of, id }: Pick<TestResult, 'run' | 'case' | 'id'>): DraftKey => `${PREFIX}${run}:${of}:${id}`

const isResult = (value: unknown): value is TestResult => typeof value === 'object' && value !== null && ['id', 'run', 'case', 'status', 'recordedAt'].every(field => typeof (value as Record<string, unknown>)[field] === 'string') && 'tested' in value

function read(key: string, text: string): Unsent[] {
  try {
    const { result, refused = null } = JSON.parse(text) as { result?: unknown; refused?: Refusal | null }
    return isResult(result) ? [{ key: key as DraftKey, result, refused }] : []
  } catch {
    return []
  }
}

let last: { texts: readonly string[]; list: readonly Unsent[] } = { texts: [], list: [] }

export function unsentIn(kept: Readonly<Record<string, string>> = {}): readonly Unsent[] {
  const found = Object.entries(kept).filter(([key]) => key.startsWith(PREFIX))
  const texts = found.flat()
  if (texts.length !== last.texts.length || texts.some((text, i) => text !== last.texts[i])) {
    last = { texts, list: found.flatMap(([key, text]) => read(key, text)).toSorted((a, b) => a.result.recordedAt.localeCompare(b.result.recordedAt)) }
  }
  return last.list
}

const writtenIn = ({ result, refused }: Pick<Unsent, 'result' | 'refused'>): string => JSON.stringify({ result, ...(refused && { refused }) })

const refusalOf = (error: unknown): Refusal | null => {
  const { status = 0, code = '', message = '' } = (typeof error === 'object' && error !== null ? error : {}) as { status?: number; code?: string; message?: string }
  return FINAL.has(status) || FINAL_CODES.has(code) ? { code, message } : null
}

export function createUnsent(door: UnsentDoor) {
  const tried = new Set<string>()
  const answered = new Set<string>()
  const listeners = new Set<() => void>()
  let stuck = false
  let again = false
  let going: Promise<void> | null = null
  let cancel: (() => void) | null = null

  const setStuck = (next: boolean) => {
    cancel?.()
    cancel = next ? door.later(() => void send(), TRY_AGAIN_MS) : null
    if (stuck === next) return
    stuck = next
    for (const fn of listeners) fn()
  }

  const waiting = (): Unsent[] => unsentIn(door.kept()).filter(one => !one.refused && !answered.has(one.result.id))

  const first = (list: readonly Unsent[]): Unsent | undefined => {
    const ids = new Set(list.map(one => one.result.id))
    return list.find(({ result }) => ![result.undoes, ...result.after ?? []].some(id => id && ids.has(id))) ?? list[0]
  }

  async function sendAll(): Promise<void> {
    for (let one = first(waiting()); one; one = first(waiting())) {
      if (!door.reachable()) return setStuck(true)
      const { key, result } = one
      try {
        await door.ready(result.run)
        if (!(key in door.kept())) continue
        tried.add(result.id)
        await door.send(result)
      } catch (error) {
        const refused = refusalOf(error)
        if (!refused) return setStuck(true)
        door.keep(key, result.undoes ? '' : writtenIn({ result, refused }))
        door.refused({ key, result, refused })
        continue
      }
      answered.add(result.id)
      void door.arrived(result.id).then(() => door.keep(key, ''))
    }
    setStuck(false)
  }

  function send(): Promise<void> {
    again = true
    going ??= (async () => {
      while (again) {
        again = false
        await sendAll()
      }
    })().finally(() => { going = null })
    return going
  }

  return {
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    stuck: () => stuck,
    waiting,
    send,
    add(result: TestResult) {
      door.keep(unsentKey(result), writtenIn({ result, refused: null }))
      void send()
    },
    put: (one: Unsent) => door.keep(one.key, writtenIn(one)),
    drop: (one: Pick<Unsent, 'key'>) => door.keep(one.key, ''),
    retry(run: string) {
      for (const one of unsentIn(door.kept())) if (one.refused && one.result.run === run) door.keep(one.key, writtenIn({ ...one, refused: null }))
      return send()
    },
    takeBack(result: TestResult, undo: TestResult) {
      const kept = unsentIn(door.kept()).find(one => one.result.id === result.id)
      if (kept && (kept.refused || !tried.has(result.id))) return door.keep(kept.key, '')
      this.add(undo)
    },
  }
}

export type UnsentStore = ReturnType<typeof createUnsent>
