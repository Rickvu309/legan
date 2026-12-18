export const localVersions = revisions => (revisions ?? []).map(r => ({
  n: r.n,
  author: r.who ?? null,
  reason: r.reason ?? (r.who === 'legan' ? 'agent' : 'edit'),
  restoredFrom: r.restoredFrom ?? null,
  applied: r.applied ?? true,
  date: r.date,
  time: r.time ?? '',
}))

export function versionNote(v) {
  if (v.reason === 'restore') return v.restoredFrom ? `Restored version ${v.restoredFrom}` : 'Restored an earlier version'
  if (v.reason === 'conflict') return 'Not applied, edited elsewhere'
  if (v.reason === 'agent_not_applied') return 'Not applied, edited while Legan worked'
  return ''
}

export function authorName(author, me, nameOf) {
  if (author === 'legan') return 'Legan'
  if (author && author === me) return 'You'
  return author ? nameOf(author) || 'Former member' : ''
}

export const historyRow = (v, { me, nameOf }) => ({
  n: v.n,
  title: `Version ${v.n}`,
  who: authorName(v.author, me, nameOf),
  note: versionNote(v),
})
