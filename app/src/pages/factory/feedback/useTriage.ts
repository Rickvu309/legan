import { useEffect, useRef, useState } from 'react'
import type { FeedbackStatus } from '../../../../../shared/index.ts'
import { useHotkey } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import { currentItems, onUndone, setItemStatus } from './actions.ts'
import type { Item } from './model.ts'

export type Picking = { anchor: HTMLElement; ids: string[] }

type Triage = { rows: readonly Item[]; open: Item | null; selected: readonly string[]; clear: () => void }

const rowNode = (id: string) => document.querySelector<HTMLElement>(`.fb-table [data-row="${CSS.escape(id)}"]`)
export const focusTable = () => document.querySelector<HTMLElement>('.fb-table [data-row][tabindex="0"]')?.focus()

const focusedId = (): string | null => document.activeElement?.closest<HTMLElement>('.fb-table [data-row]')?.dataset['row'] ?? null

export function useTriage({ rows, open, selected, clear }: Triage) {
  const [picking, setPicking] = useState<Picking | null>(null)
  const following = useRef<Item | null>(null)

  const isOpen = !!open
  useEffect(() => onUndone(ids => {
    const [first] = currentItems(ids)
    if (!first) return
    if (isOpen) navigate(recordPath('feedback', first.key), { replace: true })
    else requestAnimationFrame(() => rowNode(first.id)?.focus())
  }), [isOpen])

  const chosen = (): string[] => {
    if (selected.length) return [...selected]
    const id = open?.id ?? focusedId()
    if (!id) focusTable()
    return id ? [id] : []
  }

  const nextNew = (ids: readonly string[]): Item | null => {
    const last = Math.max(...ids.map(id => rows.findIndex(row => row.id === id)))
    const waiting = rows.filter(row => row.place === 'new' && !ids.includes(row.id))
    return waiting.find(row => rows.indexOf(row) > last) ?? waiting[0] ?? null
  }

  const watch = (ids: readonly string[]) => {
    following.current = rows.some(row => ids.includes(row.id) && row.place === 'new') ? nextNew(ids) : null
  }

  const moveOn = () => {
    const next = following.current
    clear()
    if (!next) return
    if (open) navigate(recordPath('feedback', next.key), { replace: true })
    else requestAnimationFrame(() => rowNode(next.id)?.focus())
  }

  const pickTheme = (anchor?: HTMLElement, ids = chosen()) => {
    if (!ids.length) return
    watch(ids)
    setPicking({ ids, anchor: anchor ?? rowNode(ids[0]!) ?? document.body })
  }

  const put = (status: FeedbackStatus, ids = chosen()) => {
    if (!ids.length) return
    watch(ids)
    setItemStatus(currentItems(ids), status)
    moveOn()
  }

  useHotkey('t', () => pickTheme(open ? document.querySelector<HTMLElement>('.fb-main') ?? undefined : undefined))
  useHotkey('d', () => put('dismissed'))

  return { picking, stopPicking: () => setPicking(null), pickTheme, dismiss: (ids?: string[]) => put('dismissed', ids), moveOn }
}
