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
      const marked = new Set(inOrder.filter(turn => isMarked(turn) || behind(turn).some(hasNone)))
      const reached = new Set<string>()
      for (let size = -1; size < reached.size;) {
        size = reached.size
        const inChats = new Map([...chats.keys()].map(session => [session, [] as Row[]]))
        for (const turn of inOrder) {
          const before = inChats.get(turn.session_id)!
          if (marked.has(turn) || behind(turn).some(id => reached.has(id))) before.push(turn)
          if (before.some(one => counts(one, turn))) reached.add(turn.id)
        }
      }
      return reached
    },
  }
}
