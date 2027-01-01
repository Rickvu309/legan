import { getState, subscribe } from '../store.ts'

export type Read = { text: string; lineCount: number; truncated: boolean; damaged?: true }

export const KNOWN_FILES = 300

const known = new Map<string, Read>()
const listeners = new Set<(id: string, read: Read) => void>()

export function watchText(listener: (id: string, read: Read) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

let stop: (() => unknown) | null = null

function forget(): void {
  known.clear()
  stop?.()
  stop = null
}

export const knownText = (fileId: string): Read | undefined => known.get(fileId)

export function rememberText(fileId: string, read: Read): void {
  if (read.text === 'waiting') return
  if (!stop) {
    const { session } = getState()
    stop = subscribe(() => { if (getState().session !== session) forget() })
  }
  known.delete(fileId)
  known.set(fileId, read)
  for (const listener of listeners) listener(fileId, read)
  for (const oldest of known.keys()) {
    if (known.size <= KNOWN_FILES) return
    known.delete(oldest)
  }
}
