import { update, useStore } from '../../lib/store.js'

export function saveDraft(key, text) {
  update(s => {
    const drafts = { ...s.composerDrafts }
    if (text) drafts[key] = text
    else delete drafts[key]
    return { composerDrafts: drafts }
  })
}

export function useDraft(key) {
  const text = useStore(s => s.composerDrafts?.[key] ?? '')
  return [text, value => saveDraft(key, value)]
}
