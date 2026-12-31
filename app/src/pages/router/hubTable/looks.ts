import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { hasOpenLayer } from '../../../design-system/index.ts'
import { countMoves } from './needs.ts'

const LOOK_MS = 1000

export function useStayed(...places: readonly unknown[]): () => () => boolean {
  const [moves] = useState(countMoves)
  const at = JSON.stringify(places)
  useLayoutEffect(() => () => moves.moved(), [at, moves])
  return () => {
    const [stayed, covered] = [moves.mark(), hasOpenLayer()]
    return () => stayed() && (covered || !hasOpenLayer())
  }
}

export function noteFocus(): () => boolean {
  const from = document.activeElement
  const near = from?.closest('[tabindex="-1"]')
  return () => {
    const active = document.activeElement
    return active === from || active === document.body || !!near?.contains(active)
  }
}

export type Look = { turn: number; take: (machine: string, box: HTMLElement) => boolean }

export function useLook(): [Look, (machine: string) => void] {
  const wanted = useRef<{ machine: string; from: Element | null; at: number } | null>(null)
  const [turn, setTurn] = useState(0)
  const take = useCallback((machine: string, box: HTMLElement) => {
    const look = wanted.current
    if (look?.machine !== machine) return false
    wanted.current = null
    const active = document.activeElement
    return Date.now() - look.at < LOOK_MS && (!look.from?.isConnected || active === look.from || !!active?.contains(box))
  }, [])
  return [{ turn, take }, machine => {
    wanted.current = { machine, from: document.activeElement, at: Date.now() }
    setTurn(n => n + 1)
  }]
}
