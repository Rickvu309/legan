import { update, useStore } from './store.ts'

export function saveDraft(key: string, text: string): void {
  update(s => {
    const drafts = { ...s.composerDrafts }
    if (text) drafts[key] = text
    else delete drafts[key]
    return { composerDrafts: drafts }
  })
}

export function useDraft(key: string): [string, (value: string) => void] {
  const text = useStore(s => s.composerDrafts?.[key] ?? '')
  return [text, value => saveDraft(key, value)]
}
