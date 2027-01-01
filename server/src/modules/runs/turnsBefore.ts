type Turn = { id: string; session_id: string; without: readonly string[] }

export function hasUpTo<R extends Turn>(inOrder: readonly R[], is: (turn: R) => boolean): (id: string) => boolean {
  const placeOf = new Map(inOrder.map((turn, place) => [turn.id, place]))
  const found = Map.groupBy(inOrder.filter(is), turn => turn.session_id)
  return id => {
    const place = placeOf.get(id)
    const asked = place === undefined ? undefined : inOrder[place]
    const before = asked && found.get(asked.session_id)
    if (!asked || !before || place === undefined) return false
    const left = new Set(asked.without)
    return before.some(turn => placeOf.get(turn.id)! <= place && !left.has(turn.id))
  }
}
