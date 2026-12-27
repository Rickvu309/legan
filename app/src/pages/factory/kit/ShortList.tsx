import { useState, type ReactNode } from 'react'
import { Button } from '../../../design-system/index.ts'
import { startOf } from './shortList.ts'

type ShortListOptions<T> = { first: number; keep?: (row: T) => boolean }

export function useShortList<T>(rows: readonly T[], { first, keep }: ShortListOptions<T>): { shown: readonly T[]; more: ReactNode } {
  const [all, setAll] = useState(false)
  const start = startOf(rows, first, keep)
  return {
    shown: all ? rows : start,
    more: start.length < rows.length && <Button kind="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length.toLocaleString('en-US')}`}</Button>,
  }
}
