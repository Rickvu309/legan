import { useEffect, type RefObject } from 'react'

let asked: string | null = null

export const askForCriterion = (order: string): void => { asked = order }

export function useAskedCriterion(order: string, record: RefObject<Element | null>): void {
  useEffect(() => {
    if (asked !== order) return
    const frame = requestAnimationFrame(() => {
      asked = null
      record.current?.querySelector<HTMLTextAreaElement>('.fac-crit.is-new textarea')?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [order])
}
