const touchedAt = s => [s.createdAt, ...s.activities.map(a => a.at), ...s.runs.map(r => r.endedAt ?? r.startedAt)].filter(Boolean).sort().at(-1) ?? ''

const touches = (s, id) => s.document === id || !!s.documents?.includes(id)

export function workOf(doc, sessions, issues) {
  const threads = sessions.filter(s => touches(s, doc.id)).sort((a, b) => touchedAt(b).localeCompare(touchedAt(a)))
  const ids = [...new Set([doc.issue, ...threads.map(s => s.issue)].filter(Boolean))]
  const chat = threads.find(s => s.document === doc.id) ?? threads.reduce((first, s) => !first || (s.createdAt ?? '') < (first.createdAt ?? '') ? s : first, null)
  return { threads, items: ids.map(id => issues.find(i => i.id === id)).filter(Boolean), chat }
}

export const threadTitle = (session, issues) => session.title?.trim() || issues.find(i => i.id === session.issue)?.title || 'Untitled thread'
