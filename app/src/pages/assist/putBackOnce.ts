import { exclusively } from './sendLock.ts'

const MARKS = 'legan.drafts.back'
const MOST_MARKS = 50
const STORED_WITHIN_MS = 2000
const LOOK_MS = 50

export function storedDraft(key: string): string | null {
  for (const [name, kept] of Object.entries(localStorage)) {
    if (!name.startsWith('legan.drafts.')) continue
    const text: unknown = JSON.parse(kept)?.composerDrafts?.[key]
    if (typeof text === 'string') return text
  }
  return null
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
    for (let waited = 0; waited < STORED_WITHIN_MS && !tryOr(stored, false); waited += LOOK_MS) await new Promise(resolve => setTimeout(resolve, LOOK_MS))
    if (tryOr(stored, false)) tryOr(() => localStorage.setItem(MARKS, JSON.stringify([...marks(), id, ...tried].slice(-MOST_MARKS))), undefined)
  })
}
