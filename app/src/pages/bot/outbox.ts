import type { IssueFile } from '../../../../shared/index.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { pendingUndos } from '../../lib/undo/index.ts'
import { getState, subscribe } from '../../lib/store.ts'
import type { Reply, Source } from './conversation.ts'

export const KEEP_TRYING_MS: number = 5 * 60_000

const KEY = /^bot:(msg-[\w-]+)$/
const WAITS_MS = [1000, 2000, 5000, 15_000, 30_000]

type Kept = { text: string; files: IssueFile[]; seen: string | null; at: string; answer?: Reply; paused?: string | null }

export type Unsent = Kept & { id: string; state: 'sending' | 'late' | 'sent' | 'unsent'; why: string | null }

type Deps = { send: Source['send']; newId(): string; onRepeat(): void; now?(): number; wait?(ms: number): Promise<unknown> }

function readKept(saved: string): Kept | null {
  try {
    const kept = JSON.parse(saved) as Partial<Kept> | null
    return kept && typeof kept.text === 'string' && typeof kept.at === 'string' && Array.isArray(kept.files) ? { text: kept.text, files: kept.files, seen: kept.seen ?? null, at: kept.at, ...(kept.answer && { answer: kept.answer }), ...(kept.paused === null || typeof kept.paused === 'string' ? { paused: kept.paused } : {}) } : null
  } catch {
    return null
  }
}

export const leftIn = (drafts: Partial<Record<string, string>> | undefined): (Kept & { id: string })[] => Object.entries(drafts ?? {}).flatMap(([key, saved]) => {
  const id = KEY.exec(key)?.[1]
  const message = id && saved ? readKept(saved) : null
  return id && message ? [{ ...message, id }] : []
}).sort(inOrder)

const inOrder = (a: Kept, b: Kept): number => a.at.localeCompare(b.at)

const TOO_MUCH = 'A message can have up to 20,000 characters and 10 files. Edit it, then send it again.'

const refusal = (error: unknown): string | null => {
  const { status = 0, code, message = '' } = error as { status?: number; code?: string; message?: string }
  if (code === 'invalid_request') return TOO_MUCH
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status) ? message : null
}

const deleted = pendingUndos<string>()
const cleared = pendingUndos<string>()

export function createOutbox({ send, newId, onRepeat, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: Deps) {
  const arriving = new Map<string, Unsent>()
  const refused = new Map<string, string | null>()
  const late = new Set<string>()
  const watchers = new Set<() => void>()
  let drafts = getState().composerDrafts
  let shown: Unsent[] = []
  let working = false
  let open = false

  const kept = (): Unsent[] => leftIn(getState().composerDrafts).map(({ paused, ...message }) => (
    { ...message, state: paused !== undefined || refused.has(message.id) ? 'unsent' : late.has(message.id) ? 'late' : 'sending', why: paused ?? refused.get(message.id) ?? null }
  ))

  function tell(): void {
    shown = [...arriving.values(), ...kept().filter(message => !arriving.has(message.id))].sort(inOrder)
    for (const watcher of watchers) watcher()
  }

  const due = (): Unsent | undefined => kept().find(message => message.state !== 'unsent')

  const tooOld = (message: Kept): boolean => now() - Date.parse(message.at) > KEEP_TRYING_MS

  async function work(): Promise<void> {
    if (working) return
    working = true
    let failures = 0
    try {
      for (let next = due(); open && next; next = due()) {
        const { id, text, files, seen, answer } = next
        if (tooOld(next)) {
          refused.set(id, null)
          onRepeat()
          tell()
          continue
        }
        try {
          const { stored } = await send({ id, text, files: files.map(file => file.fileId), seen, ...(answer && { answer }) })
          deleted.cancel(key => key === id)
          cleared.cancel(typed => typed.trim() === text)
          failures = 0
          if (stored) arriving.set(id, { ...next, state: 'sent' })
          else onRepeat()
          drop(id)
        } catch (error) {
          const why = refusal(error)
          if (why !== null || tooOld(next)) refused.set(id, why)
          else {
            late.add(id)
            tell()
            await wait(WAITS_MS[Math.min(failures++, WAITS_MS.length - 1)]!)
          }
        }
        tell()
      }
    } finally {
      working = false
    }
  }

  function drop(id: string): void {
    refused.delete(id)
    late.delete(id)
    saveDraft(`bot:${id}`, '')
  }

  function keep(id: string, message: Kept): void {
    refused.delete(id)
    late.delete(id)
    saveDraft(`bot:${id}`, JSON.stringify(message))
    tell()
    void work()
  }

  return {
    get: () => shown,
    subscribe(watcher: () => void) {
      watchers.add(watcher)
      return () => void watchers.delete(watcher)
    },
    start() {
      open = true
      for (const message of kept()) if (tooOld(message)) refused.set(message.id, null)
      tell()
      void work()
      const off = subscribe(() => {
        const next = getState().composerDrafts
        if (next === drafts) return
        drafts = next
        tell()
      }) as () => void
      return () => {
        open = false
        off()
      }
    },
    send: (text: string, files: readonly IssueFile[], seen: string | null, answer?: Reply) => keep(newId(), { text, files: [...files], seen, at: new Date(now()).toISOString(), ...(answer && { answer }) }),
    again({ id, text, files, seen, answer }: Unsent) {
      keep(id, { text, files, seen, at: new Date(now()).toISOString(), ...(answer && { answer }) })
    },
    remove(id?: string) {
      if (!id) {
        const typed = getState().composerDrafts['bot']
        if (!typed) return
        saveDraft('bot', '')
        return cleared.keep(typed, words => {
          const current = getState().composerDrafts['bot']
          if (current !== words) saveDraft('bot', [words, current].filter(Boolean).join('\n\n'))
        })
      }
      const message = leftIn(getState().composerDrafts).find(one => one.id === id)
      if (!message) return
      const paused = message.paused ?? refused.get(id) ?? null
      drop(id)
      tell()
      return deleted.keep(id, () => {
        if (arriving.has(id) || getState().composerDrafts[`bot:${id}`]) return
        saveDraft(`bot:${id}`, JSON.stringify({ ...message, paused }))
      })
    },
    arrived(ids: ReadonlySet<unknown>) {
      deleted.cancel(id => ids.has(id))
      const here = shown.filter(message => ids.has(message.id))
      for (const { id, state } of here) {
        if (state === 'sent') arriving.delete(id)
        else drop(id)
      }
      if (here.length) tell()
    },
  }
}

export type Outbox = ReturnType<typeof createOutbox>
