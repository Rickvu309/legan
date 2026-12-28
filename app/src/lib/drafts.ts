import { update, useStore } from './store.ts'

type DraftKey = `factory:${string}` | `factory-chat:${string}` | `attempt:${string}` | 'work' | 'bot' | `bot:${string}` | `work:${string}` | `session:${string}` | `start:${string}` | `issue:${string}` | `comment:${string}` | `reply:${string}`

export const takenFiles = new WeakMap<object, (id: string) => boolean>()

export function saveDraft(key: DraftKey, text: string, taken?: (id: string) => boolean): void {
  update(s => {
    const drafts = { ...s.composerDrafts }
    if (taken) takenFiles.set(drafts, taken)
    if (text) drafts[key] = text
    else delete drafts[key]
    return { composerDrafts: drafts }
  })
}

export function useDraft(key: DraftKey): [string, (value: string) => void] {
  const text = useStore(s => s.composerDrafts?.[key] ?? '')
  return [text, value => saveDraft(key, value)]
}
