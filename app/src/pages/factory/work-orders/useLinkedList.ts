import { useLayoutEffect, useRef } from 'react'
import { sinceOpening } from '../kit/shortList.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { useArriving } from '../kit/useArriving.ts'
import type { OrderRow } from './row.ts'

export function useLinkedList(page: string, linked: readonly OrderRow[]) {
  const previous = useRef<ReturnType<typeof sinceOpening> | null>(null)
  const current = sinceOpening(previous.current, page, linked.map(row => row.id), useArriving())
  useLayoutEffect(() => { previous.current = current })
  const { shown, more } = useShortList(linked, { first: 8, keep: row => current.added.has(row.id) })
  return { linked, shown, more }
}

export type LinkedList = ReturnType<typeof useLinkedList>
