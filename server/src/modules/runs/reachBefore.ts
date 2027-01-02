import type { RunRow } from './store.ts'

export type Turn = Pick<RunRow, 'id' | 'session_id' | 'without'> & { n: string }

export function turnsBefore<Row extends Turn>(rows: readonly Row[]) {
  const inOrder = rows.toSorted((one, other) => Number(one.n) - Number(other.n))
  const byId = new Map<string, Row>(inOrder.map(row => [row.id, row]))
  const chats = Map.groupBy(inOrder, row => row.session_id)
  const counts = (turn: Row, asked: Row) => Number(turn.n) <= Number(asked.n) && !asked.without.includes(turn.id)

  function hasNone(id: string): boolean {
    const asked = byId.get(id)
    return !asked || !chats.get(asked.session_id)!.some(turn => counts(turn, asked))
  }

  return {
    has: (id: string): boolean => byId.has(id),

    upTo(id: string): Row[] {
      const asked = byId.get(id)
      return asked ? chats.get(asked.session_id)!.filter(turn => counts(turn, asked)) : []
    },

    reaching(isMarked: (turn: Row) => boolean, behind: (turn: Row) => readonly string[] = () => []): ReadonlySet<string> {
      const closed = inOrder.filter(turn => isMarked(turn) || behind(turn).some(hasNone))
      const heardBy = Map.groupBy(inOrder.flatMap(turn => behind(turn).map(id => ({ id, turn }))), ({ id }) => id)
      const open = new Map([...chats].map(([session, turns]) => [session, [...turns]]))
      const reached = new Set<string>()
      for (const turn of closed) {
        const left = open.get(turn.session_id)!
        const without: Row[] = []
        while (left.length && Number(left.at(-1)!.n) >= Number(turn.n)) {
          const after = left.pop()!
          if (after.without.includes(turn.id)) without.push(after)
          else {
            reached.add(after.id)
            for (const { turn: next } of heardBy.get(after.id) ?? []) closed.push(next)
          }
        }
        left.push(...without.toReversed())
      }
      return reached
    },
  }
}
