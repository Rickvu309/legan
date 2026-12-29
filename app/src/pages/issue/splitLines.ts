import { pastedLines } from '../../lib/pastedLines/pastedLines.ts'

const MOST_LINES = 100
const MOST_CHARACTERS = 100_000

export function linesToSplit(text: string): string[] {
  if (text.length > MOST_CHARACTERS) return []
  const lines = pastedLines(text)
  return lines.length > 1 && lines.length <= MOST_LINES ? lines : []
}

export function unsplit(subs: readonly string[], lines: readonly string[], title: string, above: readonly string[] = []): { subs: string[]; at: number } {
  const left = [...lines], before = [...above]
  let first = -1
  const kept = subs.filter((sub, i) => {
    const stood = before.indexOf(sub)
    if (stood >= 0) {
      before.splice(stood, 1)
      return true
    }
    const same = left.indexOf(sub)
    if (same < 0) return true
    left.splice(same, 1)
    if (first < 0) first = i
    return false
  })
  const at = first < 0 ? kept.length : first
  return { subs: kept.toSpliced(at, 0, title), at }
}
