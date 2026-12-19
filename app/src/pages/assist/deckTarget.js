export function deckTarget(docId, { items = [], threads = [] } = {}, sessions = []) {
  const item = items[0]
  if (item) return { issue: item.id, session: sessions.find(s => s.issue === item.id)?.id ?? null }
  const chat = threads.find(t => t.document === docId) ?? threads.at(-1)
  return { issue: null, session: chat?.id ?? null }
}
