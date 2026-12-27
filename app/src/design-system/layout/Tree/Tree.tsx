import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FocusEvent, KeyboardEvent, MouseEvent } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { fold } from '../../foundations/fold.ts'
import { Icon } from '../../icons/Icon.tsx'
import { isShortcutKey } from '../../hooks/useHotkey.ts'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { Menu, type MenuItem } from '../../overlays/Menu/Menu.tsx'
import type { PopoverAnchor } from '../../overlays/Popover/Popover.tsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import { useDesignSystem } from '../../provider/DesignSystemProvider.tsx'
import { loadStored, saveStored } from '../../hooks/stored.ts'
import { isCut } from '../../hooks/useCut.ts'
import { flyFrom, type FlyOrigin } from '../../hooks/useFlip.ts'
import { describeMove, flattenTree, holdersOf, indexTree, sectionKey, staysPut, stepMove, type TreeCount, type TreeItem, type TreeMove, type TreeNode, type TreeSection, type TreeStep } from './tree/model.ts'
import { useTreeDrag, type TreeDragSource } from './tree/drag.ts'
import { partsOf, useTreeWindow } from './tree/window.ts'
import './Tree.css'

export type { TreeCount, TreeItem, TreeMove, TreeSection }

export interface TreeProps {
  id: string
  label: string
  sections: TreeSection[]
  selected?: string | null
  onOpen?: (id: string) => void
  onAdd?: (at: { section: string, parent: string | null }) => void
  menu?: (item: TreeItem) => MenuItem[]
  onRename?: (id: string, label: string) => void
  renaming?: string | null
  onRenamingChange?: (id: string | null) => void
  onMove?: (move: TreeMove) => void
  canMove?: (move: TreeMove) => boolean
}

interface TreeRowProps extends TreeNode {
  tabbable: boolean
  selected: boolean
  holds: boolean
  lifted: boolean
  menuOpen: boolean
  renaming: boolean
  addLabel: string | undefined
  hasMenu: boolean
  emptyId: string | undefined
  onRenamed: (id: string, value: string | null, refocus: boolean) => void
  onRefused: () => void
}

interface OpenMenu {
  key: string
  anchor: PopoverAnchor
}

const STEPS: Record<string, TreeStep> = { ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'in', ArrowLeft: 'out' }
const MOVES: { step: TreeStep, label: string, shortcut: string }[] = [
  { step: 'up', label: 'Up', shortcut: '⌥ ↑' }, { step: 'down', label: 'Down', shortcut: '⌥ ↓' },
  { step: 'in', label: 'Into the item above', shortcut: '⌥ →' }, { step: 'out', label: 'Out one level', shortcut: '⌥ ←' },
]
const TYPING = 600

const countsOf = ({ counts, count = 0, countLabel = '' }: TreeItem): TreeCount[] =>
  [...count > 0 ? [{ icon: '', count, label: countLabel }] : [], ...(counts ?? []).filter(({ count }) => count > 0)]

function TreeRename({ label, onDone, onRefused }: { label: string, onDone: (value: string | null, refocus: boolean) => void, onRefused: () => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const [refused, setRefused] = useState(false)
  useLayoutEffect(() => {
    done.current = false
    ref.current!.focus({ preventScroll: true })
    ref.current!.select()
  }, [])
  const finish = (value: string | null, refocus: boolean) => {
    if (done.current) return
    done.current = true
    onDone(value, refocus)
  }
  return (
    <span className="tree-rename" data-refused={refused || undefined}>
      <Input bare ref={ref} aria-label={'Rename ' + label} invalid={refused} defaultValue={label} placeholder="Enter a name"
      autoComplete="off" spellCheck={false} onChange={() => setRefused(false)}
      onBlur={e => finish(e.target.value.trim() || null, false)}
      onKeyDown={e => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape') {
          e.preventDefault()
          finish(null, true)
        } else if (e.key === 'Enter') {
          e.preventDefault()
          const value = e.currentTarget.value.trim()
          if (value) return finish(value, true)
          setRefused(true)
          onRefused()
        }
      }} />
    </span>
  )
}

const TreeRow = memo(function TreeRow({
  rowKey, label, item, depth, level, position, size, open, unreadInside, tabbable, selected, holds, lifted, menuOpen, renaming, addLabel, hasMenu, emptyId, onRenamed, onRefused,
}: TreeRowProps) {
  const { routeHref } = useDesignSystem()
  const labelRef = useRef<HTMLSpanElement>(null)
  const counts = item ? countsOf(item) : []
  const status = item?.status
  const decision = status?.priority
  const visible = status ? counts.slice(0, decision ? 0 : 1) : counts
  const unread = item?.unread || unreadInside
  const trail = !!(visible.length || unread || decision)
  const tally = [item?.status?.label, ...counts.map(({ count, label }) => `${count} ${label}`.trim())].filter(Boolean).join(', ')
  const name = [label, tally, item?.unread && 'unread', !item?.unread && unreadInside && 'unread inside'].filter(Boolean).join(', ')
  const reach = tabbable ? 0 : -1
  const hasActions = !!addLabel || (!!item && hasMenu)
  const classes = ['tree-row', !item && 'tree-section', (selected || holds) && 'is-current', lifted && 'is-lifted', menuOpen && 'is-open', renaming && 'is-renaming',
    !renaming && hasActions && 'has-actions', !renaming && !!item && hasMenu && 'has-menu', !renaming && trail && 'has-trail'].filter(Boolean).join(' ')
  const about = status || counts.some(({ label }) => label) ? tally : ''
  const tip = () => {
    const cut = !!labelRef.current && isCut(labelRef.current)
    return (cut || status) && about ? <span className="tree-tip"><span>{label}</span><span>{about}</span></span> : cut ? label : about
  }
  const inside = item ? <>
    <span className="tree-icon" aria-hidden="true">
      {(open === undefined || status) && item.icon && <Icon name={item.icon} size={14} />}
      {status?.icon && <span className="tree-state" data-tone={status.tone}><Icon name={status.icon} size={10} /></span>}
    </span>
    {renaming ? <TreeRename label={label} onDone={(value, refocus) => onRenamed(item.id, value, refocus)} onRefused={onRefused} />
      : <span ref={labelRef} className="tree-label">{label}</span>}
  </> : <>
    <span ref={labelRef} className="tree-label">{label}</span>
    {open !== undefined && <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />}
  </>
  return (
    <Tooltip whileExpanded label={renaming ? '' : tip} side="right">
      <div role="treeitem" className={classes} data-row={rowKey} data-state={status ? true : undefined} tabIndex={reach} aria-label={name} aria-level={level} aria-posinset={position} aria-setsize={size}
        aria-expanded={open} aria-selected={item ? selected : undefined} aria-describedby={emptyId}
        style={{ '--depth': depth } as CSSProperties}>
        {item?.to && !renaming ? <a className="tree-link" href={routeHref(item.to)} tabIndex={-1} draggable={false}>{inside}</a> : <span className="tree-link">{inside}</span>}
        {item && open !== undefined && (
          <button type="button" className="tree-caret" data-act="toggle" tabIndex={-1} aria-label={(open ? 'Collapse ' : 'Expand ') + label}>
            <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} />
          </button>
        )}
        {!renaming && hasActions && (
          <span className="tree-actions" onFocus={event => event.stopPropagation()}>
            {addLabel && <IconButton icon="plus" size="sm" data-act="add" tabIndex={reach} label={addLabel} tooltip={!item && addLabel} />}
            {item && hasMenu && <IconButton icon="more" size="sm" data-act="menu" tabIndex={reach} label={'Actions for ' + label} tooltip={false} aria-haspopup="menu" aria-expanded={menuOpen} />}
          </span>
        )}
        {!renaming && trail && (
          <span className="tree-trail" aria-hidden="true" data-attention={status?.attention || undefined}>
            {decision && <span className="tree-status" data-attention><Icon name="alert" size={13} /></span>}
            {unread && <span className="tree-unread" />}
            {visible.map(({ icon, count, label }) => <span key={label} className="tree-count" data-count={count > 999 ? '999+' : count}>{icon && <Icon name={icon} size={12} />}</span>)}
          </span>
        )}
      </div>
    </Tooltip>
  )
})

export function Tree(props: TreeProps) {
  return <StoredTree key={props.id} {...props} />
}

function StoredTree({ id, label, sections, selected = null, onOpen, onAdd, menu, onRename, renaming: named, onRenamingChange, onMove, canMove }: TreeProps) {
  const uid = useId()
  const root = useRef<HTMLDivElement>(null)
  const index = useMemo(() => indexTree(sections), [sections])
  const holders = useMemo(() => new Set(holdersOf(index, selected)), [index, selected])
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => {
    const keys = new Set(loadStored<string[]>('legan.tree.' + id, []))
    for (const key of [...holders, ...holdersOf(index, named)]) keys.delete(key)
    return keys
  })
  const nodes = useMemo(() => flattenTree(sections, closed), [sections, closed])
  const [active, setActive] = useState<string | null>(null)
  const [ownRenaming, setOwnRenaming] = useState<string | null>(null)
  const [opened, setOpened] = useState<OpenMenu | null>(null)
  const [said, setSaid] = useState('')
  const [wanted, setWanted] = useState<string | null>(null)
  const { window: view, update: look } = useTreeWindow(root, nodes)
  const renaming = named === undefined ? ownRenaming : named
  const typed = useRef({ text: '', time: 0 })
  const focused = useRef<{ key: string, at: number } | null>(null)
  const pending = useRef<{ key: string, focus?: boolean, from?: FlyOrigin } | null>(null)

  const say = (text: string) => setSaid(last => last === text ? text + '\u00a0' : text)
  const rowOf = (key: string) => root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`) ?? null
  const showRow = (el: HTMLElement | null, focus = false) => {
    if (focus) el?.focus({ preventScroll: true })
    el?.scrollIntoView({ block: 'nearest' })
    look()
  }
  const focusRow = (key: string | undefined) => {
    if (key == null) return
    if (!rowOf(key)) flushSync(() => setWanted(key))
    showRow(rowOf(key), true)
  }
  const setOpen = (keys: string[], open: boolean) => {
    if (keys.every(key => closed.has(key) !== open)) return
    const next = new Set(closed)
    for (const key of keys) if (open) next.delete(key); else next.add(key)
    setClosed(next)
    saveStored('legan.tree.' + id, [...next])
  }
  const toggle = (node: TreeNode) => {
    if (node.open === undefined) return
    const at = document.activeElement?.closest<HTMLElement>('[data-row]')?.dataset['row']
    if (node.open && at && at !== node.rowKey && root.current!.contains(document.activeElement)
      && (node.item ? holdersOf(index, at).includes(node.id) : index.get(at)?.section.id === node.id)) focusRow(node.rowKey)
    setOpen([node.rowKey], !node.open)
  }
  const setRenaming = (next: string | null) => { setOwnRenaming(next); onRenamingChange?.(next) }

  const shown = useRef({ selected: holders.size ? selected : null, renaming: null as string | null })
  useLayoutEffect(() => {
    if (selected == null) shown.current.selected = null
    if (renaming == null) shown.current.renaming = null
    const reveal = (key: string | null, kind: 'selected' | 'renaming') => {
      if (key == null || shown.current[kind] === key || !index.has(key)) return
      shown.current[kind] = key
      pending.current = { key }
      setOpen(holdersOf(index, key), true)
    }
    reveal(selected, 'selected')
    reveal(renaming, 'renaming')
  })
  const started = useRef(false)
  useLayoutEffect(() => {
    if (!started.current && (!view || view.measured)) {
      started.current = true
      if (selected != null) showRow(rowOf(selected))
    }
    const next = pending.current, el = next && rowOf(next.key)
    if (el) {
      pending.current = null
      showRow(el, next.focus)
      flyFrom(next.from, el)
    } else if (next && next.key !== wanted && nodes.some(node => node.rowKey === next.key)) setWanted(next.key)
    const was = focused.current
    if (was && document.activeElement === document.body && nodes.length && !rowOf(was.key)) {
      const { rowKey } = nodes[Math.min(was.at, nodes.length - 1)]!
      const near = rowOf(rowKey)
      if (near) showRow(near, true)
      else {
        pending.current = { key: rowKey, focus: true }
        setWanted(rowKey)
      }
    }
  })

  const move = (id: string, step: TreeStep) => {
    const next = stepMove(sections, index, id, step)
    const { label: name } = index.get(id)!.item
    if (!next || canMove?.(next) === false) return say(`${name} can’t move ${step === 'in' ? 'into another item' : step === 'out' ? 'out of here' : 'further ' + step}`)
    apply(next)
  }
  const apply = (next: TreeMove, from?: FlyOrigin) => {
    if (staysPut(index, next)) return
    pending.current = { key: next.id, focus: !from, from }
    setOpen([sectionKey(next.section), ...next.parent == null ? [] : [next.parent, ...holdersOf(index, next.parent)]], true)
    setActive(next.id)
    say(describeMove(sections, index, next, label))
    onMove!(next)
  }

  const source = useRef<TreeDragSource>(null!)
  source.current = {
    nodes, index, enabled: !!onMove && renaming == null,
    allows: next => canMove?.(next) !== false,
    open: key => setOpen([key], true),
    drop: (next, from) => apply(next, { ...from, at: performance.now() }),
  }
  const { drag, ghost, line, press } = useTreeDrag(root, source)

  const live = useRef({ onRename, setRenaming, say, index })
  live.current = { onRename, setRenaming, say, index }
  const onRenamed = useCallback((id: string, value: string | null, refocus: boolean) => {
    const { onRename, setRenaming, index } = live.current
    if (refocus) pending.current = { key: id, focus: true }
    setRenaming(null)
    if (value && value !== index.get(id)?.item.label) onRename?.(id, value)
  }, [])
  const onRefused = useCallback(() => live.current.say('Enter a name'), [])

  const nodeAt = (event: { target: EventTarget }) => {
    const el = (event.target as Element).closest<HTMLElement>('[data-row]')
    const key = el?.dataset['row']
    const node = key == null ? undefined : nodes.find(node => node.rowKey === key)
    return el && node ? { el, node } : null
  }
  const showMenu = (node: TreeNode, anchor: PopoverAnchor) => {
    if (node.item && menu?.(node.item).length) setOpened({ key: node.rowKey, anchor })
  }
  const onClick = (event: MouseEvent<HTMLElement>) => {
    const hit = nodeAt(event)
    if (!hit || (event.target as Element).closest('input')) return
    const { node, el } = hit
    const button = (event.target as Element).closest<HTMLElement>('[data-act]')
    const act = button?.dataset['act']
    if (act === 'toggle') return toggle(node)
    if (act === 'add') {
      if (node.item) setOpen([node.id], true)
      return onAdd!({ section: node.section, parent: node.item ? node.id : null })
    }
    if (act === 'menu') return opened?.key === node.rowKey ? setOpened(null) : showMenu(node, button!)
    if (!node.item) return toggle(node)
    if (el.classList.contains('is-renaming') || (node.item.to && (event.metaKey || event.ctrlKey || event.shiftKey))) return
    if (onOpen) onOpen(node.id)
    else if (!node.item.to) toggle(node)
  }
  const onMouseDown = (event: MouseEvent<HTMLElement>) => {
    const hit = nodeAt(event)
    if (!hit || event.button !== 0 || (event.target as Element).closest('input, .tree-actions')) return
    event.preventDefault()
    hit.el.focus({ preventScroll: true })
  }
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    const hit = nodeAt(event)
    if (!hit?.node.item || !menu || (event.target as Element).closest('input')) return
    event.preventDefault()
    hit.el.focus({ preventScroll: true })
    const { clientX: x, clientY: y } = event
    showMenu(hit.node, { left: x, right: x, top: y, bottom: y })
  }
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const key = nodeAt(event)?.node.rowKey
    if (key == null) return
    focused.current = { key, at: nodes.findIndex(node => node.rowKey === key) }
    setActive(key)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const hit = nodeAt(event)
    if (!hit || event.nativeEvent.isComposing) return
    const { node, el } = hit
    const { key } = event
    const onButton = event.target !== el
    const at = nodes.indexOf(node)
    const run = (action: () => void) => { event.preventDefault(); action() }
    if (key === 'ContextMenu' || (event.shiftKey && key === 'F10')) {
      const box = el.querySelector('.tree-link')!.getBoundingClientRect()
      return run(() => { el.focus(); showMenu(node, { left: box.left + 8, right: box.left + 8, top: box.top, bottom: box.bottom }) })
    }
    if (event.altKey && STEPS[key]) {
      if (node.item && onMove) run(() => move(node.id, STEPS[key]!))
      return
    }
    if (event.metaKey || event.ctrlKey || event.altKey || (onButton && (key === 'Enter' || key === ' '))) return
    if (onButton && key === 'Escape') return run(() => el.focus())
    if (key === 'Enter' || (key === ' ' && Date.now() - typed.current.time > TYPING)) {
      return run(() => el.querySelector('.tree-link')!.dispatchEvent(new globalThis.MouseEvent('click', { bubbles: true, cancelable: true, view: window, shiftKey: event.shiftKey })))
    }
    if (key === 'F2') return node.item && onRename ? run(() => setRenaming(node.id)) : undefined
    if (key === 'ArrowDown') return run(() => focusRow(nodes[at + 1]?.rowKey))
    if (key === 'ArrowUp') return run(() => focusRow(nodes[at - 1]?.rowKey))
    if (key === 'Home') return run(() => focusRow(nodes[0]!.rowKey))
    if (key === 'End') return run(() => focusRow(nodes.at(-1)!.rowKey))
    if (key === 'ArrowRight') return run(() => {
      if (node.open === false) toggle(node)
      else if (node.open && nodes[at + 1] && nodes[at + 1]!.level > node.level) focusRow(nodes[at + 1]!.rowKey)
    })
    if (key === 'ArrowLeft') return run(() => {
      if (node.open) toggle(node)
      else if (node.parent != null) focusRow(node.parent)
      else if (node.item) focusRow(sectionKey(node.section))
    })
    if (key.length !== 1) return
    const time = Date.now()
    const typing = time - typed.current.time <= TYPING ? typed.current.text : ''
    if (!typing && isShortcutKey(key)) return
    const text = typing + fold(key)
    const from = text.length > 1 ? at : at + 1
    const match = [...nodes.slice(from), ...nodes.slice(0, from)].find(node => fold(node.label).startsWith(text))
    if (!match) return
    typed.current = { text, time }
    run(() => focusRow(match.rowKey))
  }

  const keys = new Set(nodes.map(node => node.rowKey))
  const tabbable = active != null && keys.has(active) ? active : selected != null && keys.has(selected) ? selected : nodes[0]?.rowKey
  const lifted = drag == null ? undefined : index.get(drag)?.item
  const opener = opened ? index.get(opened.key)?.item : undefined
  const hasLead = useMemo(() => [...index.values()].some(({ item }) => item.icon || item.children?.length), [index])
  const addLabels = new Map(sections.map(section => [section.id, section.addLabel]))
  const itemsOf = (item: TreeItem): MenuItem[] => {
    const items = menu!(item)
    if (!onMove) return items
    const moves: MenuItem = {
      label: 'Move', icon: 'orderDirection',
      submenu: MOVES.map(({ step, label, shortcut }) => {
        const next = stepMove(sections, index, item.id, step)
        return { label, shortcut, disabled: !next || canMove?.(next) === false, onSelect: () => move(item.id, step) }
      }),
    }
    const gap = items.findIndex(entry => entry.separator)
    return gap < 0 ? [...items, moves] : [...items.slice(0, gap), moves, ...items.slice(gap)]
  }
  const pinned = new Set([tabbable, selected, renaming, opened?.key, drag, wanted, nodes.find(node => node.item)?.rowKey].filter(key => key != null))
  const empties = new Map(sections.flatMap(section => section.empty && !section.items.length ? [[section.id, section.empty] as const] : []))

  return (
    <div ref={root} className={'tree' + (hasLead ? ' has-lead' : '') + (onMove ? ' can-move' : '')}>
      <div role="tree" aria-label={label} className="tree-rows" onClick={onClick} onMouseDown={onMouseDown} onContextMenu={onContextMenu}
        onFocusCapture={onFocus} onBlurCapture={() => { focused.current = null }} onKeyDown={onKeyDown} onPointerDown={press}>
        {partsOf(nodes, view, pinned).flatMap(({ node, rows, gap }) => {
          if (!node) return [<div key={'gap:' + gap} role="none" className="tree-gap" style={{ height: rows * view!.pitch - view!.between, marginBottom: view!.between }} />]
          const empty = !node.item && node.open ? empties.get(node.section) : undefined
          const emptyId = empty ? uid + node.section : undefined
          const own = node.item && drag != null && (node.id === drag || holdersOf(index, node.id).includes(drag))
          const row = (
            <TreeRow key={node.rowKey} {...node} tabbable={node.rowKey === tabbable} selected={!!node.item && node.id === selected}
              holds={!!node.item && node.open === false && holders.has(node.rowKey)} lifted={!!own} menuOpen={opened?.key === node.rowKey}
              renaming={!!node.item && node.id === renaming} hasMenu={!!menu} emptyId={emptyId} onRenamed={onRenamed} onRefused={onRefused}
              addLabel={onAdd && (node.item ? 'Add inside ' + node.label : addLabels.get(node.section) ?? 'Add to ' + node.label)} />
          )
          return empty ? [row, <div key={node.rowKey + ':empty'} id={emptyId} className="tree-empty">{empty}</div>] : [row]
        })}
      </div>
      <div ref={line} className="tree-line" hidden />
      <div role="status" className="sr-only">{said}</div>
      {opened && opener && (
        <Menu anchor={opened.anchor} align={'tagName' in opened.anchor ? 'end' : 'start'} onClose={() => setOpened(null)} label={opener.label} width={200} items={itemsOf(opener)} />
      )}
      {lifted && createPortal(
        <div ref={ghost} className="tree-ghost" aria-hidden="true">
          {lifted.icon && <Icon name={lifted.icon} size={14} />}
          <span className="tree-label">{lifted.label}</span>
        </div>, document.body)}
    </div>
  )
}
