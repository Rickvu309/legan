import { flushDrafts, remote } from '../../lib/remote/index.ts'
import { exclusively } from './sendLock.ts'

const MARKS = 'legan.drafts.back'
const MOST_MARKS = 50
const STORED_WITHIN_MS = 2000
const LOOK_MS = 50

const textIn = (kept: string, key: string): string | null => {
  const text: unknown = JSON.parse(kept)?.composerDrafts?.[key]
  return typeof text === 'string' ? text : null
}

let scriptedOwner: string | undefined

export function scriptDraftOwner(owner: string | undefined): void {
  scriptedOwner = owner
}

export function storedDraft(key: string, owner = scriptedOwner ?? remote()?.draftOwner): string | null {
  if (!owner) return null
  const own = localStorage.getItem(`legan.drafts.one.${owner}.composerDrafts.${key}`)
  return textIn(own ?? localStorage.getItem('legan.drafts.' + owner) ?? 'null', key)
}

const marks = (): string[] => {
  const list: unknown = JSON.parse(localStorage.getItem(MARKS) ?? '[]')
  return Array.isArray(list) ? list.filter(id => typeof id === 'string') : []
}

const tryOr = <T>(read: () => T, otherwise: T): T => {
  try {
    return read()
  } catch {
    return otherwise
  }
}

export function putBackOnce(id: string, tried: readonly string[], { put, follow, stored }: { put: () => void; follow: () => void; stored: () => boolean }): Promise<void> {
  return exclusively(id, async () => {
    if (tryOr(() => marks().includes(id), false)) return follow()
    put()
    flushDrafts()
    for (let waited = 0; waited < STORED_WITHIN_MS && !tryOr(stored, false); waited += LOOK_MS) await new Promise(resolve => setTimeout(resolve, LOOK_MS))
    if (tryOr(stored, false)) tryOr(() => localStorage.setItem(MARKS, JSON.stringify([...marks(), id, ...tried].slice(-MOST_MARKS))), undefined)
  })
}
