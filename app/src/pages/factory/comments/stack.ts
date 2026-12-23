export type Standing = { id: string; top: number; height: number }

export function stacked(cards: readonly Standing[], active: string | null, gap: number): Map<string, number> {
  const tops = new Map<string, number>()
  const pivot = Math.max(0, cards.findIndex(card => card.id === active))
  let floor = -Infinity
  for (const { id, top, height } of cards.slice(pivot)) {
    const at = Math.max(top, floor)
    tops.set(id, at)
    floor = at + height + gap
  }
  let ceiling = cards[pivot]?.top ?? 0
  for (const { id, top, height } of cards.slice(0, pivot).toReversed()) {
    const at = Math.min(top, ceiling - gap - height)
    tops.set(id, at)
    ceiling = at
  }
  const over = Math.min(0, ...tops.values())
  if (over < 0) {
    let from = 0
    for (const { id, height } of cards) {
      const at = Math.max(tops.get(id)!, from)
      tops.set(id, at)
      from = at + height + gap
    }
  }
  return tops
}
