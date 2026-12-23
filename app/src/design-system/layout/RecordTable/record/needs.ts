import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import type { RecordTableColumn } from './columns.ts'

const PADDING = 24
const HEAD = 40
const NAME = 68
const STEP = 24
const SLACK = 2

type Pen = (text: string, weight: string) => number

function penOf(box: HTMLElement): Pen {
  const { fontSize, fontFamily, letterSpacing } = getComputedStyle(box)
  const pen = document.createElement('canvas').getContext('2d')!
  const known = new Map<string, number>()
  return (text, weight) => {
    const key = weight + text
    if (!known.has(key)) {
      pen.font = `${weight} ${fontSize} ${fontFamily}`
      pen.letterSpacing = letterSpacing === 'normal' ? '0px' : letterSpacing
      known.set(key, pen.measureText(text).width)
    }
    return known.get(key)!
  }
}

export function needsOf<T>(columns: readonly RecordTableColumn<T>[], rows: readonly T[], measure: Pen, depth?: (row: T) => number): Map<string, number> {
  return new Map(columns.flatMap(({ key, label, fit }, index): [string, number][] => {
    if (!fit) return []
    let widest = 0
    for (const row of rows) {
      const [text, extra = 0] = fit(row)
      widest = Math.max(widest, measure(text, index ? '400' : '500') + extra + (index ? PADDING : NAME + STEP * (depth?.(row) ?? 0)))
    }
    return [[key, Math.ceil(Math.max(widest + SLACK, typeof label === 'string' ? measure(label, '500') + HEAD : 0))]]
  }))
}

export function useNeeds<T>(scroller: RefObject<HTMLElement | null>, columns: readonly RecordTableColumn<T>[], rows: readonly T[], depth?: (row: T) => number): ReadonlyMap<string, number> {
  const [pen, setPen] = useState<{ measure: Pen } | null>(null)
  const wanted = columns.some(column => column.fit)
  useLayoutEffect(() => { if (wanted && scroller.current) setPen({ measure: penOf(scroller.current) }) }, [wanted, scroller])
  useEffect(() => {
    if (!wanted) return
    let here = true
    void document.fonts.ready.then(() => { if (here && scroller.current) setPen({ measure: penOf(scroller.current) }) })
    return () => { here = false }
  }, [wanted, scroller])
  return useMemo(() => pen ? needsOf(columns, rows, pen.measure, depth) : new Map(), [pen, columns, rows, depth])
}
