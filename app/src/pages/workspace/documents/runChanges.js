import { changeCount, diffBlocks } from './docDiff.js'

const appliedOnly = versions => (Array.isArray(versions) ? versions : []).filter(v => v && Number.isInteger(v.n) && v.applied !== false).toSorted((a, b) => b.n - a.n)

export function runSpan(versions, n = null) {
  const applied = appliedOnly(versions)
  const kept = n == null ? null : (Array.isArray(versions) ? versions : []).find(v => v && v.n === n && v.applied === false)
  if (kept) return applied.length ? { run: kept.run ?? null, after: kept, before: applied[0], current: false, kept: true } : null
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

const idOf = entry => (entry.slide ?? entry.block).id

export function reviewSteps(entries, present = null) {
  const steps = []
  let gone = []
  let last = null
  const place = anchor => {
    if (gone.length) steps.push({ kind: 'removed', anchor, items: gone })
    gone = []
  }
  for (const entry of entries ?? []) {
    if (entry.kind === 'removed') { gone.push(entry.slide ?? entry.block); continue }
    const id = idOf(entry)
    if (present && !present.has(id)) continue
    place({ id, edge: 'start' })
    if (entry.kind !== 'same') steps.push({ kind: entry.kind, id, entry })
    last = id
  }
  place(last == null ? null : { id: last, edge: 'end' })
  return steps
}

const lead = text => text.match(/^[\s\p{P}]*/u)[0]
const tail = text => text.match(/[\s\p{P}]*$/u)[0]

export function insertedSpans(parts) {
  const spans = []
  let pos = 0
  parts.forEach((part, i) => {
    if (part.kind === 'del') return
    if (part.kind === 'ins') {
      const old = parts[i - 1]?.kind === 'del' ? parts[i - 1].text : ''
      const head = lead(part.text), end = tail(part.text)
      const keepHead = old && lead(old) === head ? head.length : head.match(/^\s*/)[0].length
      const keepEnd = old && tail(old) === end ? end.length : end.match(/\s*$/)[0].length
      const start = pos + keepHead, stop = pos + part.text.length - keepEnd
      if (stop > start) spans.push([start, stop])
    }
    pos += part.text.length
  })
  return spans
}

export const stepCount = entries => reviewSteps(entries).length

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
