import { update, useStore } from './store.ts'

type DraftKey = `factory:${string}` | `factory-chat:${string}` | `attempt:${string}` | 'work' | 'bot' | `bot:${string}` | `work:${string}` | `session:${string}` | `start:${string}` | `issue:${string}` | `comment:${string}` | `reply:${string}`

export type Arrival = { from: string; keys: string[] }
type FileEdit = { taken: (id: string) => boolean; dropUploads: string[]; moving: boolean; arrival?: Arrival }
export const fileEdits = new WeakMap<object, FileEdit>()

export function saveDraft(key: DraftKey, text: string, edit?: FileEdit): void {
  update(s => {
    const drafts = { ...s.composerDrafts }
    if (edit) fileEdits.set(drafts, edit)
    if (text) drafts[key] = text
    else delete drafts[key]
    return { composerDrafts: drafts }
  })
}

export function useDraft(key: DraftKey): [string, (value: string) => void] {
  const text = useStore(s => s.composerDrafts?.[key] ?? '')
  return [text, value => saveDraft(key, value)]
}
