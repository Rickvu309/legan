import { useEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent } from 'react'
import { SelectionBar, toast, useHotkey } from '../../design-system/index.ts'
import { getRoute } from '../../lib/router.ts'
import { getState, update, useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { openFromList } from '../issue/issueNav.ts'
import { copyOf } from '../issue/lifecycle.ts'
import { deleteIssues, PROP_MENUS } from '../issue/menus.tsx'
import { RowMenu, noAnchor } from './Parts.tsx'
import { openViewDialog } from './ViewDialog.tsx'

type RowMenuProps = ComponentProps<typeof RowMenu>
type Anchor = RowMenuProps['anchor']
type Named = { id: string }

export type ListMenu = {
  kind: string
  anchor: Anchor
  ids: string[]
  issueId?: string | undefined
  bar?: boolean
  side?: RowMenuProps['side']
  align?: RowMenuProps['align']
}

type IssueRowsOptions = {
  ids: string[]
  viewKey: string
  crumbs: Parameters<typeof openFromList>[1]['crumbs']
  onFilter: () => void
  view: Parameters<typeof openViewDialog>[0]
  active?: boolean
  scrolls?: boolean
  leadsChords?: boolean
}

export function useIssueRows({ ids: flatIds, viewKey, crumbs, onFilter, view, active = true, scrolls = false, leadsChords = false }: IssueRowsOptions) {
  const favorites = useStore(s => s.favorites)
  const [sel, setSel] = useState(() => new Set<string>())
  const [focusId, setFocusId] = useState<string | null>(null)
  const [menu, setMenu] = useState<ListMenu | null>(null)
  const anchorRef = useRef<string | null>(null)
  const hoverRef = useRef<string | null>(null)
  const rowEls = useRef<Record<string, HTMLElement>>({})
  const actionsBtn = useRef<HTMLButtonElement>(null)
  const [shownView, setShownView] = useState(viewKey)
  if (shownView !== viewKey) {
    setShownView(viewKey)
    setSel(new Set())
    setFocusId(null)
    anchorRef.current = null
  }
  const selIds = useMemo(() => flatIds.filter(id => sel.has(id)), [flatIds, sel])

  useEffect(() => {
    const visible = new Set<string | null>(flatIds)
    if (sel.size !== selIds.length) setSel(new Set(selIds))
    if (focusId && !visible.has(focusId)) setFocusId(null)
    if (!visible.has(anchorRef.current)) anchorRef.current = null
    if (!visible.has(hoverRef.current)) hoverRef.current = null
  }, [flatIds, selIds, sel.size, focusId])
  useEffect(() => { if (!active) setMenu(null) }, [active])

  const clear = () => setSel(new Set())
  const toggleSel = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const rangeTo = (id: string) => {
    const a = flatIds.indexOf(anchorRef.current ?? focusId ?? id), b = flatIds.indexOf(id)
    if (a < 0 || b < 0) return toggleSel(id)
    const [lo, hi] = a < b ? [a, b] : [b, a]
    setSel(s => new Set([...s, ...flatIds.slice(lo, hi + 1)]))
  }
  const select = (e: MouseEvent, issue: Named) => {
    if (e.shiftKey) rangeTo(issue.id)
    else { toggleSel(issue.id); anchorRef.current = issue.id }
    setFocusId(issue.id)
  }

  const targetsFor = (id: string) => (sel.has(id) && sel.size > 1 ? selIds : [id])
  const openProp = (kind: string, anchor: Anchor, issue?: Named | null) => setMenu({ kind, anchor, issueId: issue?.id, ids: issue ? targetsFor(issue.id) : selIds })
  const onContext = (e: MouseEvent, issue: Named) => { e.preventDefault(); setMenu({ kind: 'row', anchor: noAnchor(e.clientX, e.clientY), ids: targetsFor(issue.id) }) }
  const closeMenu = () => {
    setMenu(null)
    if (menu?.issueId) requestAnimationFrame(() => {
      if ((menu.anchor as HTMLElement).isConnected || document.activeElement !== document.body) return
      const row = rowEls.current[menu.issueId!]
      row?.querySelector<HTMLElement>(`[data-property="${menu.kind}"]`)?.focus()
    })
  }
  const isFav = (id: string) => favorites.some(f => f.kind === 'issue' && f.id === id)
  const toggleFav = (ids: string[]) => {
    const all = ids.every(isFav)
    update(s => ({ favorites: all ? s.favorites.filter(f => !(f.kind === 'issue' && ids.includes(f.id))) : [...s.favorites, ...ids.filter(id => !isFav(id)).map(id => ({ kind: 'issue' as const, id }))] }))
    toast(all ? 'Removed from favorites' : 'Added to favorites')
  }
  const removeIssues = (ids: string[]) => deleteIssues(ids, { gone: clear })
  const copyIssue = (id: string) => {
    const i = getState().issues.find(x => x.id === id)
    if (i) actions.newIssue?.({ ...copyOf(i), status: i.status })
  }
  const open = (id: string) => openFromList(id, { ids: flatIds, to: getRoute().raw, crumbs })
  const onRowClick = (e: MouseEvent, issue: Named) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) { e.preventDefault(); select(e, issue); return }
    open(issue.id)
  }

  const move = (dir: number) => {
    if (!flatIds.length) return
    const at = flatIds.indexOf(focusId ?? hoverRef.current ?? '')
    const next = flatIds[Math.min(flatIds.length - 1, Math.max(0, at < 0 ? (dir > 0 ? 0 : flatIds.length - 1) : at + dir))]!
    setFocusId(next)
    if (scrolls) rowEls.current[next]?.scrollIntoView({ block: 'nearest' })
  }
  const targetId = () => focusId ?? hoverRef.current
  const targets = () => { const id = targetId(); return selIds.length ? selIds : id ? [id] : [] }
  const extend = (dir: number) => {
    const at = flatIds.indexOf(targetId() ?? '')
    if (at < 0) return move(dir)
    const cur = flatIds[at]!
    if (!sel.has(cur) || !flatIds.includes(anchorRef.current!)) {
      anchorRef.current = cur
      setFocusId(cur)
      setSel(s => new Set([...s, cur]))
      return
    }
    const to = Math.min(flatIds.length - 1, Math.max(0, at + dir))
    const from = flatIds.indexOf(anchorRef.current!)
    const span = (x: number, y: number) => flatIds.slice(Math.min(x, y), Math.max(x, y) + 1)
    setSel(s => {
      const next = new Set(s)
      for (const id of span(from, at)) next.delete(id)
      for (const id of span(from, to)) next.add(id)
      return next
    })
    setFocusId(flatIds[to]!)
    if (scrolls) rowEls.current[flatIds[to]!]?.scrollIntoView({ block: 'nearest' })
  }
  const keyMenu = (kind: string) => () => {
    const ids = targets()
    if (!ids.length) return
    const el = rowEls.current[ids[0]!]
    if (el) setMenu({ kind, anchor: el.querySelector<HTMLElement>('.title') || el, ids })
  }
  const openActions = () => setMenu(m => m?.bar ? null : { kind: 'row', bar: true, anchor: actionsBtn.current, ids: selIds, side: 'top', align: 'center' })
  const saveView = () => openViewDialog(view)
  const marked = !!focusId || selIds.length > 0

  useHotkey('j|arrowdown', () => move(1), { enabled: active })
  useHotkey('k|arrowup', () => move(-1), { enabled: active })
  useHotkey('enter', () => { if (focusId) open(focusId) }, { enabled: active && !!focusId })
  useHotkey('x', () => { const id = targetId(); if (id) { toggleSel(id); anchorRef.current = id; setFocusId(id) } }, { enabled: active })
  useHotkey('escape', () => { if (sel.size) clear(); else setFocusId(null) }, { enabled: active && marked })
  useHotkey('mod+a', () => setSel(new Set(flatIds)), { enabled: active })
  useHotkey('s', keyMenu('status'), { enabled: active })
  useHotkey('a', keyMenu('assignee'), { enabled: active })
  useHotkey('l', keyMenu('labels'), { enabled: active })
  useHotkey('shift+d', keyMenu('due'), { enabled: active })
  useHotkey('p', keyMenu('priority'), { enabled: active && (marked || !leadsChords) })
  useHotkey('shift+p', keyMenu('project'), { enabled: active })
  useHotkey('alt+v', saveView, { enabled: active })
  useHotkey('f', onFilter, { enabled: active })
  useHotkey('alt+f', () => { if (targetId()) toggleFav(targets()) }, { enabled: active })
  useHotkey('mod+k', openActions, { enabled: active && selIds.length > 0 })
  useHotkey('shift+j|shift+arrowdown', () => extend(1), { enabled: active })
  useHotkey('shift+k|shift+arrowup', () => extend(-1), { enabled: active })
  useHotkey('mod+backspace', () => { const ids = targets(); if (ids.length) removeIssues(ids) }, { enabled: active })

  const Prop = menu && menu.kind !== 'row' ? PROP_MENUS[menu.kind as keyof typeof PROP_MENUS] : null
  const menus = menu && (Prop
    ? <Prop key={menu.kind} anchor={menu.anchor} ids={menu.ids} onClose={closeMenu} />
    : <RowMenu anchor={menu.anchor} ids={menu.ids} align={menu.align} side={menu.side} favorite={menu.ids.every(isFav)} onFavorite={() => toggleFav(menu.ids)}
        onCopyIssue={copyIssue} onDelete={removeIssues}
        openProp={kind => setMenu({ kind, anchor: menu.anchor, ids: menu.ids })} onClose={() => setMenu(m => m?.kind === 'row' ? null : m)} />)
  const bar = (
    <SelectionBar count={selIds.length} onClear={clear} onActions={openActions} actionsRef={actionsBtn}
      actionsOpen={menu?.kind === 'row' && menu.bar} />
  )
  return { sel, focusId, hoverRef, rowEls, menu, select, openProp, onContext, onRowClick, open, saveView, menus, bar, marked }
}
