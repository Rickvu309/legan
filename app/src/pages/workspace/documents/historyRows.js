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

export const localDeckVersions = versions => (versions ?? []).map(v => {
  const restored = /^Restored version (\d+)$/.exec(v.note ?? '')
  return {
    n: v.n,
    at: v.at,
    author: v.by ?? null,
    reason: v.applied === false ? 'conflict' : restored ? 'restore' : v.by === 'legan' ? 'agent' : 'edit',
    restoredFrom: restored ? Number(restored[1]) : null,
    applied: v.applied !== false,
    note: restored || v.note === 'Saved by you' ? '' : v.note ?? '',
  }
})

export const historyRow = (v, { me, nameOf }) => ({
  n: v.n,
  title: `Version ${v.n}`,
  who: authorName(v.author, me, nameOf),
  note: versionNote(v) || v.note || '',
})

export function restoreSentence(n, { takesOut, bringsBack, rewrites }, noun = 'block') {
  const blocks = count => `${count} ${noun}${count === 1 ? '' : 's'}`
  const parts = [
    takesOut && `takes out ${blocks(takesOut)} you have now`,
    bringsBack && `brings back ${blocks(bringsBack)}`,
    rewrites && `rewrites ${blocks(rewrites)}`,
  ].filter(Boolean)
  if (!parts.length) return `Version ${n} has the same text as the document now.`
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  return `Restoring version ${n} ${list}.`
}

export const changedSentence = (n, previous) => previous ? `What version ${n} changed from version ${previous}.` : `Version ${n} is the first version.`

