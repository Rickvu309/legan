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

type Queue = { add(value: number): void; take(): number | undefined }

function createQueue(): Queue {
  const heap: number[] = []
  const swap = (a: number, b: number) => {
    const kept = heap[a]!
    heap[a] = heap[b]!
    heap[b] = kept
  }
  return {
    add(value) {
      let at = heap.push(value) - 1
      for (let up = (at - 1) >> 1; at > 0 && heap[up]! > heap[at]!; up = (at - 1) >> 1) {
        swap(up, at)
        at = up
      }
    },
    take() {
      const first = heap[0]
      const last = heap.pop()
      if (!heap.length || last === undefined) return first
      heap[0] = last
      for (let at = 0; ;) {
        const left = 2 * at + 1
        const least = left + 1 < heap.length && heap[left + 1]! < heap[left]! ? left + 1 : left
        if (least >= heap.length || heap[least]! >= heap[at]!) return first
        swap(at, least)
        at = least
      }
    },
  }
}

export function inOrder<R extends Placed>(list: readonly R[]): R[] {
  const sorted = list.toSorted(newestFirst)
  const before = sorted.map(one => [one.after ?? []].flat())
  const places = Map.groupBy(sorted.keys(), i => sorted[i]!.id)
  const followers = new Map<string, number>()
  for (const id of before.flat()) followers.set(id, (followers.get(id) ?? 0) + 1)
  const free = createQueue()
  for (const [i, { id }] of sorted.entries()) if (!followers.get(id)) free.add(i)
  const taken = new Set<number>()
  let first = 0
  return sorted.map(() => {
    while (taken.has(first)) first++
    const at = free.take() ?? first
    taken.add(at)
    for (const id of before[at]!) {
      const left = followers.get(id)! - 1
      followers.set(id, left)
      if (!left) for (const i of places.get(id) ?? []) if (!taken.has(i)) free.add(i)
    }
    return sorted[at]!
  })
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
