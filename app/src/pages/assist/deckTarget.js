export function deckTarget({ items = [], chat = null } = {}, sessions = []) {
  const item = items[0]
  if (item) return { issue: item.id, session: sessions.find(s => s.issue === item.id)?.id ?? null }
  return { issue: null, session: chat?.id ?? null }
}
