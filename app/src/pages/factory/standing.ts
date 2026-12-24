import type { TestCase, TestResult } from '../../../../shared/index.ts'

export type Placed = Pick<TestResult, 'id' | 'run' | 'status' | 'after' | 'undoes' | 'recordedAt' | 'at' | 'agent'>

export type Standing<R extends Placed> = { result: R | null; toConfirm: R | null }

function newestFirst(a: Placed, b: Placed): number {
  if (a.at && b.at) return b.at.localeCompare(a.at) || b.id.localeCompare(a.id)
  if (a.at || b.at) return a.at ? 1 : -1
  return b.recordedAt.localeCompare(a.recordedAt) || b.id.localeCompare(a.id)
}

export function headsOf<R extends Placed>(list: readonly R[]): R[] {
  const replaced = new Set(list.flatMap(one => one.after ?? []))
  return list.filter(one => !replaced.has(one.id))
}

export function inOrder<R extends Placed>(list: readonly R[]): R[] {
  const ordered: R[] = []
  let left = list.toSorted(newestFirst)
  while (left.length) {
    const next = headsOf(left)[0] ?? left[0]!
    ordered.push(next)
    left = left.filter(one => one !== next)
  }
  return ordered
}

export function notUndone<R extends Placed>(ordered: readonly R[]): R[] {
  const undone = new Set(ordered.flatMap(one => one.undoes ?? []))
  return ordered.filter(one => !one.undoes && !undone.has(one.id))
}

export const counts = ({ agent, status }: Pick<TestResult, 'agent' | 'status'>): boolean => !(agent && status === 'passed')

export function standingOf<R extends Placed>(inOneRun: readonly R[]): Standing<R> {
  const [newest] = inOneRun
  const counted = inOneRun.find(counts)
  return { result: counted && counted.status !== 'untested' ? counted : null, toConfirm: newest && !counts(newest) ? newest : null }
}

export const changedSince = (result: Pick<TestResult, 'tested'>, now: Pick<TestCase, 'title' | 'preconditions' | 'steps'>): boolean => {
  const { title, preconditions, steps } = result.tested
  return JSON.stringify([title, preconditions, steps.map(one => [one.action, one.expected])]) !== JSON.stringify([now.title, now.preconditions, now.steps.map(one => [one.action, one.expected])])
}
