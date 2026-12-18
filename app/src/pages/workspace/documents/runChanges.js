import { changeCount, diffBlocks } from './docDiff.js'

const appliedOnly = versions => (Array.isArray(versions) ? versions : []).filter(v => v && Number.isInteger(v.n) && v.applied !== false).toSorted((a, b) => b.n - a.n)

export function runSpan(versions, n = null) {
  const applied = appliedOnly(versions)
  const after = n == null ? applied.find(v => v.reason === 'agent' && v.run) : applied.find(v => v.n === n && v.run)
  if (!after) return null
  const first = Math.min(...applied.filter(v => v.run === after.run).map(v => v.n))
  const before = applied.find(v => v.n < first) ?? null
  return { run: after.run, after, before, current: applied[0].n === after.n }
}

const slideKey = slide => JSON.stringify(slide)

export function diffSlides(before = [], after = []) {
  const old = new Map(before.map(s => [s.id, s]))
  const kept = new Set(after.map(s => s.id))
  const out = after.map(slide => ({
    kind: !old.has(slide.id) ? 'added' : slideKey(old.get(slide.id)) === slideKey(slide) ? 'same' : 'changed',
    slide,
  }))
  let anchor = null
  const removedAfter = new Map()
  for (const slide of before) {
    if (kept.has(slide.id)) { anchor = slide.id; continue }
    const list = removedAfter.get(anchor) ?? []
    list.push({ kind: 'removed', slide })
    removedAfter.set(anchor, list)
  }
  return [
    ...(removedAfter.get(null) ?? []),
    ...out.flatMap(entry => [entry, ...(removedAfter.get(entry.slide.id) ?? [])]),
  ]
}

export function runEntries(kind, before, after) {
  return kind === 'deck' ? diffSlides(before, after) : diffBlocks(before, after)
}

export const markedIds = entries => new Set((entries ?? [])
  .filter(e => e.kind === 'changed' || e.kind === 'added')
  .map(e => (e.slide ?? e.block).id)
  .filter(Boolean))

export { changeCount }

export const changesText = n => (n === 1 ? '1 change' : `${n} changes`)

export const REVIEWED_PREFIX = 'legan.reviewed.'

export const reviewedKey = documentId => REVIEWED_PREFIX + documentId

export function parseReviewed(raw) {
  const n = Number(raw)
  return raw != null && Number.isInteger(n) && n > 0 ? n : 0
}

export function overflowKeys(keys, keep, limit = 500) {
  const ours = keys.filter(k => k.startsWith(REVIEWED_PREFIX) && k !== keep)
  return ours.slice(0, Math.max(0, ours.length - (limit - 1)))
}
