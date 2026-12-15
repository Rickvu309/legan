// Keep the shared ends intact and compare only the changed portion. For a
// large paste, show the replacement without allocating an unbounded matrix.
function edits(before, after) {
  const lines = []
  let start = 0, left = before.length, right = after.length
  const same = (i, j) => lines.push({ type: 'context', oldNum: i + 1, newNum: j + 1, text: before[i] })
  const remove = i => lines.push({ type: 'remove', oldNum: i + 1, text: before[i] })
  const add = j => lines.push({ type: 'add', newNum: j + 1, text: after[j] })
  while (start < left && start < right && before[start] === after[start]) {
    same(start, start)
    start++
  }
  while (left > start && right > start && before[left - 1] === after[right - 1]) { left--; right-- }
  const rows = left - start, cols = right - start
  let i = start, j = start
  if (rows && cols && rows * cols <= 250000) {
    const lengths = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1))
    for (let x = rows - 1; x >= 0; x--) for (let y = cols - 1; y >= 0; y--) {
      lengths[x][y] = before[start + x] === after[start + y] ? lengths[x + 1][y + 1] + 1 : Math.max(lengths[x + 1][y], lengths[x][y + 1])
    }
    while (i < left && j < right) {
      if (before[i] === after[j]) same(i++, j++)
      else if (lengths[i + 1 - start][j - start] >= lengths[i - start][j + 1 - start]) remove(i++)
      else add(j++)
    }
  }
  while (i < left) remove(i++)
  while (j < right) add(j++)
  while (i < before.length) same(i++, j++)
  return lines
}

export function draftDiff(review) {
  if (!review?.revisions?.length) return null
  const current = review.revisions.find(v => v.n === review.rev)
  const next = review.proposal || current
  const previous = review.proposal ? current : review.revisions.find(v => v.n === review.rev - 1)
  if (!previous || !next) return null
  const before = previous.body.split('\n'), after = next.body.split('\n')
  const lines = edits(before, after)
  const header = `@@ -1,${before.length} +1,${after.length} @@`
  return { from: previous.n, to: next.n, hunks: [{ header, lines }] }
}

export function sentences(text) {
  return text.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean)
}

export function diffBodies(a, b) {
  const split = text => text.split('\n').flatMap(sentences)
  const diff = { removed: [], added: [], same: [] }
  for (const { type, text } of edits(split(a), split(b))) {
    diff[type === 'context' ? 'same' : type === 'add' ? 'added' : 'removed'].push(text)
  }
  return diff
}
