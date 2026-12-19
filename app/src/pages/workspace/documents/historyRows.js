export const isAutosave = v => v?.reason === 'saved' && v.kept === false

export function foldAutosaves(versions) {
  const chosen = versions.findIndex(v => !isAutosave(v))
  const run = chosen === -1 ? versions.length : chosen
  return run > 1 ? [versions[0], ...versions.slice(run)] : versions
}

export const versionName = (v, time) => (!isAutosave(v) ? `version ${v.n}` : time ? `the ${time} autosave` : 'the autosave')

const capital = text => text.charAt(0).toUpperCase() + text.slice(1)

export const localVersions = revisions => (revisions ?? []).map(r => ({
  n: r.n,
  kept: r.kept,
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
    reason: v.applied === false ? 'conflict' : restored ? 'restore' : v.by === 'legan' ? 'agent' : v.kept === false ? 'saved' : 'edit',
    kept: v.kept,
    restoredFrom: restored ? Number(restored[1]) : null,
    applied: v.applied !== false,
    note: restored || v.note === 'Saved by you' ? '' : v.note ?? '',
  }
})

export function historyRow(v, { me, nameOf, autosaves }) {
  if (isAutosave(v)) return { n: v.n, title: 'Autosaved', who: v.author === me ? '' : authorName(v.author, me, nameOf), note: '' }
  const note = v.reason === 'restore' && autosaves?.has(v.restoredFrom) ? 'Restored an autosave' : versionNote(v) || v.note || ''
  return { n: v.n, title: `Version ${v.n}`, who: authorName(v.author, me, nameOf), note }
}

export function restoreSentence(name, { takesOut, bringsBack, rewrites }, noun = 'block') {
  const blocks = count => `${count} ${noun}${count === 1 ? '' : 's'}`
  const parts = [
    takesOut && `takes out ${blocks(takesOut)} you have now`,
    bringsBack && `brings back ${blocks(bringsBack)}`,
    rewrites && `rewrites ${blocks(rewrites)}`,
  ].filter(Boolean)
  if (!parts.length) return `${capital(name)} has the same text as the document now.`
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  return `Restoring ${name} ${list}.`
}

export const changedSentence = (name, previous) => previous ? `What ${name} changed from ${previous}.` : `${capital(name)} is the first version.`

export const versionTitle = (v, time) => capital(versionName(v, time))

