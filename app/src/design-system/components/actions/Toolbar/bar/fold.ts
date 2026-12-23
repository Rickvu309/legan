export interface FoldWidths {
  groups: number[]
  end: number
}

export interface FoldSizes {
  room: number
  keep: boolean[]
  full: FoldWidths
  compact: FoldWidths
  rule: number
  more: number
}

export interface FoldPlan {
  compact: boolean
  folded: boolean[]
}

function need({ groups, end }: FoldWidths, folded: boolean[], rule: number, more: number): number {
  const shown = groups.filter((_, i) => !folded[i])
  return shown.reduce((sum, width) => sum + width, 0) + rule * Math.max(0, shown.length - 1)
    + (shown.length < groups.length ? more : 0) + end
}

export function planFold({ room, keep, full, compact, rule, more }: FoldSizes): FoldPlan {
  const folded = keep.map(() => false)
  if (need(full, folded, rule, more) <= room) return { compact: false, folded }
  for (let i = keep.length - 1; i >= 0 && need(compact, folded, rule, more) > room; i--) if (!keep[i]) folded[i] = true
  return { compact: true, folded }
}
