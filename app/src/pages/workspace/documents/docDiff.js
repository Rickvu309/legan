// Compare two revisions of a document body for the history dialog.
// Blocks are matched by content, so a revision's fresh block ids don't count as changes.
// A changed text block carries word level parts: same, ins and del.

const TEXTUAL = ['p', 'h', 'li', 'ol', 'check']

export const blockText = b => b.type === 'table' ? b.rows.map(r => r.join(' | ')).join('\n')
  : b.type === 'issue' || b.type === 'doc' ? b.ref || '' : b.text || ''
const signature = b => b.type + '\u0000' + blockText(b) + (b.done ? '\u0000done' : '')

// Longest common subsequence of two lists, as index pairs.
function common(a, b, same) {
  const n = a.length, m = b.length
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i][j] = same(a[i], b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const pairs = []
  let i = 0, j = 0
  while (i < n && j < m) {
    if (same(a[i], b[j])) { pairs.push([i, j]); i++; j++ }
    else if (table[i + 1][j] >= table[i][j + 1]) i++
    else j++
  }
  return pairs
}

// Group each gap's removed and inserted words, then join two replaced phrases that only a space
// separates, so "~~Email~~ 260 ~~everyone~~ contacts" reads "~~Email everyone~~ 260 contacts".
const merge = parts => {
  const items = []
  for (const part of parts) {
    const last = items.at(-1)
    if (!part.text) continue
    if (part.kind === 'same') {
      if (last?.kind === 'same') last.text += part.text
      else items.push({ ...part })
    } else if (last?.kind === 'edit') last[part.kind] += part.text
    else items.push({ kind: 'edit', del: '', ins: '', [part.kind]: part.text })
  }
  const replaced = item => item?.kind === 'edit' && item.del && item.ins
  for (let k = items.length - 2; k > 0; k--) {
    const [prev, gap, next] = [items[k - 1], items[k], items[k + 1]]
    if (gap.kind === 'same' && !gap.text.trim() && replaced(prev) && replaced(next)) {
      items.splice(k - 1, 3, { kind: 'edit', del: prev.del + gap.text + next.del, ins: prev.ins + gap.text + next.ins })
      k--
    }
  }
  return items.flatMap(item => item.kind === 'same' ? [item]
    : [item.del && { kind: 'del', text: item.del }, item.ins && { kind: 'ins', text: item.ins }].filter(Boolean))
}

export function diffWords(before, after) {
  const words = before.match(/\s+|[^\s]+/g) || [], next = after.match(/\s+|[^\s]+/g) || []
  // Keep the shared start and end out of the table, so a long paragraph stays cheap.
  let start = 0, end = 0
  while (start < words.length && start < next.length && words[start] === next[start]) start++
  while (end < words.length - start && end < next.length - start && words.at(-1 - end) === next.at(-1 - end)) end++
  const a = words.slice(start, words.length - end), b = next.slice(start, next.length - end)
  const pairs = a.length * b.length > 4e6 ? [] : common(a, b, (p, q) => p === q)
  const parts = [{ kind: 'same', text: words.slice(0, start).join('') }]
  let i = 0, j = 0
  for (const [x, y] of [...pairs, [a.length, b.length]]) {
    // Within a gap, removed words read first, as in Linear.
    if (i < x) parts.push({ kind: 'del', text: a.slice(i, x).join('') })
    if (j < y) parts.push({ kind: 'ins', text: b.slice(j, y).join('') })
    if (x < a.length) parts.push({ kind: 'same', text: a[x] })
    i = x + 1; j = y + 1
  }
  parts.push({ kind: 'same', text: words.slice(words.length - end).join('') })
  return merge(parts)
}

// Each entry: { kind: 'same' | 'changed' | 'added' | 'removed', block, parts? }.
// `block` is the newer block, except for a removed one.
export function diffBlocks(before = [], after = []) {
  const out = []
  let i = 0, j = 0
  const gap = (x, y) => {
    const removed = before.slice(i, x), added = after.slice(j, y)
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      const old = removed[k], next = added[k]
      if (old && next && old.type === next.type && TEXTUAL.includes(next.type)) {
        out.push({ kind: 'changed', block: next, parts: diffWords(blockText(old), blockText(next)) })
        continue
      }
      if (old) out.push({ kind: 'removed', block: old })
      if (next) out.push({ kind: 'added', block: next })
    }
  }
  for (const [x, y] of common(before.map(signature), after.map(signature), (p, q) => p === q)) {
    gap(x, y)
    out.push({ kind: 'same', block: after[y] })
    i = x + 1; j = y + 1
  }
  gap(before.length, after.length)
  return out
}

export const changeCount = entries => entries.filter(e => e.kind !== 'same').length
