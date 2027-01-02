import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Input } from '../../components/forms/Input/Input.tsx'
import { Keys, shortcutSteps } from '../../components/data-display/Kbd/Kbd.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { ToggleMark } from '../../components/forms/Toggle/Toggle.tsx'
import { chooseRow, placeOf, type ChosenRow } from '../chosenRow.ts'
import { composing } from '../../hooks/composing.ts'
import { Popover, type PopoverAnchor } from '../Popover/Popover.tsx'
import { findItems, firstMatch, isNamed, startingWith } from './menu/search.ts'
import { CutText } from '../Tooltip/Tooltip.tsx'
import { exitGhost } from '../exit.ts'
import { DURATION, EASE } from '../../foundations/motion.ts'
import './Menu.css'

export type MenuShortcut = string | string[]

export interface MenuItem {
  id?: string | null
  label?: ReactNode
  ariaLabel?: string
  searchText?: string
  icon?: string
  iconNode?: ReactNode
  trail?: ReactNode
  shortcut?: MenuShortcut
  checked?: boolean
  radio?: boolean
  switch?: boolean
  danger?: boolean
  disabled?: boolean
  keepOpen?: boolean
  back?: boolean
  separator?: boolean
  header?: ReactNode
  onSelect?: () => void
  submenu?: MenuItems
  submenuWidth?: number
  submenuSearch?: boolean
  submenuProps?: Partial<MenuProps>
}

export type MenuItems = MenuItem[] | ((query: string) => MenuItem[])

export interface MenuCreate {
  label: string
  onCreate: (text: string) => void
  placeholder?: string
  header?: ReactNode
  keepOpen?: boolean
}

export interface MenuBack {
  label?: ReactNode
  menu: string
}

export interface MenuProps {
  anchor?: PopoverAnchor | null
  onClose?: () => void
  items?: MenuItems
  create?: MenuCreate
  search?: boolean
  placeholder?: string
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom' | 'left' | 'right'
  gap?: number
  width?: number | null
  room?: string
  header?: ReactNode
  footer?: ReactNode
  className?: string
  label?: ReactNode
  parent?: boolean
  onComplete?: () => void
  searchShortcut?: MenuShortcut
  emptyItem?: (query: string) => MenuItem | MenuItem[]
  inline?: boolean
  autoHighlight?: boolean
  checkboxes?: boolean
  oneLine?: boolean
  onEnter?: () => void
  back?: MenuBack
}

interface OpenSub {
  row: ChosenRow
  el: HTMLElement | null
}

interface Leaving {
  layer: HTMLElement
  pop: HTMLElement
  dir: 1 | -1
}

const SLIDE = 24
const aside = (dir: number) => ({ opacity: 0, transform: `translateX(${dir * SLIDE}px)` })
const inPlace = { opacity: 1, transform: 'none' }

function leave(stage: HTMLElement | null, dir: 1 | -1): Leaving | null {
  const pop = stage?.closest<HTMLElement>('.popover')
  if (!stage || !pop) return null
  const layer = document.createElement('div')
  layer.className = 'menu-leaving'
  const top = stage.offsetTop - pop.scrollTop
  const ghost = exitGhost(stage, [[null, [inPlace, aside(-dir)]]], DURATION.base, {
    place: copy => {
      Object.assign(copy.style, { position: 'absolute', top: `${top}px`, width: `${stage.offsetWidth}px` })
      layer.append(copy)
      pop.append(layer)
    },
  })
  return ghost ? { layer, pop, dir } : null
}

const KEYS: Record<string, string> = { '⌫': 'Backspace', '↵': 'Enter' }
function matchesShortcut(shortcut: MenuShortcut, e: KeyboardEvent): boolean {
  const steps = shortcutSteps(shortcut)
  if (steps.length !== 1) return false
  const parts = [...steps[0]!]
  const key = parts.pop()!
  if (e.shiftKey !== parts.includes('⇧') || e.altKey !== parts.includes('⌥')) return false
  if (parts.includes('⌘') || parts.includes('Mod') ? !(e.metaKey || e.ctrlKey) : e.metaKey || e.ctrlKey !== parts.includes('⌃')) return false
  if (KEYS[key]) return e.key === KEYS[key]
  return key.length === 1 && (e.code === 'Key' + key.toUpperCase() || e.code === 'Digit' + key || e.key.toLowerCase() === key.toLowerCase())
}

const nameOf = ({ ariaLabel, searchText, label }: MenuItem) => ariaLabel ?? searchText ?? (typeof label === 'string' ? label : undefined)

const keyOf = (item: MenuItem, i: number) => item.id ?? nameOf(item) ?? `#${i}`

const fit = (width: number | null | undefined, room: string, opened?: number | null) => ({
  width: opened ? opened + 'px' : 'fit-content',
  minWidth: `min(${Math.max(width ?? 0, 229)}px, ${room})`,
  maxWidth: `min(${Math.max(width ?? 0, 400)}px, ${room})`,
})

export function Menu({
  anchor, onClose, items = [], create, search = !!create, placeholder = 'Search…', align, side, gap, width = 240, room = 'calc(100vw - 16px)', header, footer, className,
  label, parent, onComplete = onClose, searchShortcut, emptyItem, inline = false, autoHighlight = !inline, checkboxes = false, oneLine = false, onEnter, back,
}: MenuProps) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const typed = useRef({ text: '', time: 0 })
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [chosen, setChosen] = useState<ChosenRow | null>(null)
  const [nested, setNested] = useState<OpenSub | null>(null)
  const sub = nested?.el ? nested : null
  const drill = nested && !nested.el ? nested.row : null
  const stage = useRef<HTMLDivElement>(null)
  const leaving = useRef<Leaving | null>(null)
  const untouched = useRef(!!back)
  const [offset, setOffset] = useState<number>()
  const intent = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(intent.current), [])
  const query = q.trim()
  const fromQuery = typeof items === 'function'
  const shown = fromQuery ? items(q.trim()) : items
  const matches = query && !fromQuery ? findItems(shown, query) : shown
  const exact = query && matches.some(item => isNamed(item, query))
  const list: MenuItem[] = creating && !exact ? [] : [...matches]
  const prompt = creating ? create?.placeholder || placeholder : placeholder
  if (search && create && !exact) {
    if (create.header) list.push({ header: create.header })
    list.push({
      id: id + '-create', icon: 'plusSmall',
      label: query ? `${create.label.replace(/…$/, '')} “${q.trim()}”` : create.label,
      disabled: creating && !query,
      keepOpen: !query || create.keepOpen,
      onSelect: () => {
        if (query) create.onCreate(q.trim())
        setCreating(!query)
        setQ('')
        setChosen(null)
        field.current?.focus()
      },
    })
  }
  if (!list.length && query && emptyItem) list.push(...[emptyItem(q.trim())].flat())
  const name = String(label || anchor?.getAttribute?.('aria-label') || anchor?.textContent?.trim() || 'Actions')
  if (back) list.unshift({ id: id + '-back', back: true, icon: 'back', label: back.label, ariaLabel: `${name}, back to ${back.menu}`, onSelect: onClose, keepOpen: true })
  const keys = list.map(keyOf)
  const chosenAt = chosen ? placeOf(keys, chosen) : -1
  const subAt = sub ? placeOf(keys, sub.row) : -1
  const enabled = list.flatMap((it, i) => !it.separator && !it.header && !it.disabled ? [i] : [])
  const highlightFirst = parent || back || (search && (autoHighlight || !!query))
  const first = query && !fromQuery ? firstMatch(matches, query) : undefined
  const current = enabled.find(i => query ? list[i] === first : list[i]!.checked)
  const start = highlightFirst ? current ?? enabled.find(i => !list[i]!.back) ?? enabled[0] : undefined
  const active = chosen ? enabled.find(i => i === chosenAt) : start
  const activeId = active != null ? id + '-' + active : undefined
  const focus = () => (field.current || box.current)?.focus({ preventScroll: true })
  useLayoutEffect(() => { if (!inline && drill == null) focus() }, [search, inline, drill])
  const trigger = nested && list[placeOf(keys, nested.row)]
  const lost = nested && (!trigger?.submenu || trigger.disabled)
  useLayoutEffect(() => {
    if (!lost) return
    clearTimeout(intent.current)
    setNested(null)
    setChosen(null)
    focus()
  }, [lost])
  const [opened, setOpened] = useState<number | null>(null)
  useLayoutEffect(() => {
    const popover = !inline && box.current?.closest('.popover')
    if (popover) setOpened(Math.ceil(parseFloat(getComputedStyle(popover).width)) || null)
  }, [inline])
  useLayoutEffect(() => {
    if (activeId && !inline) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId, q, inline])
  useLayoutEffect(() => {
    if (!parent || inline) return
    const first = enabled.length ? document.getElementById(id + '-' + enabled[0]) : null
    if (first) setOffset(first.offsetTop)
  }, [parent, inline])

  const swap = (next: ChosenRow | null, dir: 1 | -1) => {
    leaving.current = leave(stage.current, dir)
    untouched.current = true
    setNested(next == null ? null : { row: next, el: null })
  }
  useLayoutEffect(() => {
    const from = leaving.current
    leaving.current = null
    if (!from) return
    from.layer.style.top = `${from.pop.scrollTop}px`
    const enter = stage.current?.animate([aside(from.dir), inPlace], { duration: DURATION.base, easing: EASE.out })
    const end = () => {
      from.layer.remove()
      enter?.cancel()
    }
    enter?.finished.then(end, () => {})
    return end
  }, [drill])

  const levelAt = drill ? placeOf(keys, drill) : -1
  const level = !lost && list[levelAt]?.submenu ? list[levelAt] : null
  const waiting = useRef(0)
  useEffect(() => () => { waiting.current++ }, [])
  const move = (i: number | undefined, pointer = false) => {
    waiting.current++
    setNested(null)
    setChosen(i == null ? null : chooseRow(keys, i))
    if (!pointer || !inline) focus()
  }
  const openSub = (i: number, hover = false): void => {
    const el = document.getElementById(id + '-' + i)
    if (!el || !list[i]?.submenu || list[i].disabled) return
    const ticket = ++waiting.current
    const moving = [el.closest('.popover'), stage.current].flatMap(box => box?.getAnimations?.() ?? []).filter(a => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity)
    if (moving.length) {
      Promise.all(moving.map(a => a.finished.catch(() => {}))).then(() => {
        if (waiting.current === ticket && el.isConnected) openSub(i, hover)
      })
      return
    }
    const row = el.getBoundingClientRect()
    const need = Math.max(list[i].submenuWidth || 184, 229) + 6
    if (inline || row.right + need <= innerWidth - 8 || row.left - need >= 8) return setNested({ row: chooseRow(keys, i), el })
    if (hover) return
    swap(chooseRow(keys, i), 1)
  }
  const choose = (i: number | undefined) => {
    if (i == null || !enabled.includes(i)) return
    const item = list[i]!
    if (item.submenu) return openSub(i)
    item.onSelect?.()
    if (!item.keepOpen) onComplete?.()
  }
  const press = (i: number, clicks: number) => {
    if (clicks > 1 && untouched.current) return
    untouched.current = false
    choose(i)
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (composing(e) || !e.currentTarget.contains(e.target as Node) || (e.target as Element).closest('.menu-around button')) return
    const at = active == null ? -1 : enabled.indexOf(active)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!enabled.length) return
      const step = e.key === 'ArrowDown' ? 1 : -1
      const next = at < 0 && step === -1 ? enabled.length - 1 : (at + step + enabled.length) % enabled.length
      move(enabled[next])
    } else if ((e.key === 'Home' || e.key === 'End') && !q) {
      e.preventDefault()
      move(e.key === 'Home' ? enabled[0] : enabled.at(-1))
    } else if (e.key === 'Enter' || (!search && e.key === ' ')) {
      e.preventDefault()
      choose(active)
    } else if (e.key === 'ArrowRight' && active != null && list[active]?.submenu) {
      e.preventDefault()
      openSub(active)
    } else if ((e.key === 'ArrowLeft' && (parent || back) && !q) || (e.key === 'Escape' && back)) {
      e.preventDefault()
      onClose!()
    } else {
      const hit = q ? undefined : enabled.find(i => list[i]!.shortcut && matchesShortcut(list[i]!.shortcut!, e))
      if (hit != null) {
        e.preventDefault()
        choose(hit)
      } else if (!search && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        const time = Date.now()
        const text = (time - typed.current.time < 600 ? typed.current.text : '') + e.key.toLowerCase()
        typed.current = { time, text }
        const next = startingWith(enabled.map(i => list[i]!), text)
        if (next) move(list.indexOf(next))
      }
    }
  }
  const content = (
    <div onKeyDown={onKey} onMouseEnter={onEnter}
      onBlur={event => {
        if (inline && !sub && !event.currentTarget.contains(event.relatedTarget)) setChosen(null)
      }}
      onMouseLeave={() => {
        if (inline && !sub && !box.current?.contains(document.activeElement) && field.current !== document.activeElement) setChosen(null)
      }}>
      {header && <div className="menu-around menu-top">{header}</div>}
      {search && (
        <div className="menu-search">
          <Input bare ref={field} aria-label={prompt} aria-controls={id} aria-activedescendant={activeId}
            placeholder={prompt} value={q} autoComplete="off"
            onChange={e => { setQ(e.target.value); setChosen(null); setNested(null) }} />
          {searchShortcut && <Keys keys={searchShortcut} kind="plain" />}
        </div>
      )}
      <div id={id} ref={box} role="menu" aria-label={name} tabIndex={search ? undefined : inline ? 0 : -1}
        aria-activedescendant={search ? undefined : activeId} className="menu-list">
        {list.map((it, i) => it.separator ? <div key={'s' + i} className="menu-sep" role="separator" /> :
          it.header ? <div key={'h' + i} className="menu-label" role="presentation">{it.header}</div> :
          <div key={it.id ?? i} id={id + '-' + i}
            className={'menu-item' + (i === active ? ' active' : '') + (it.danger ? ' danger' : '') + (it.back ? ' menu-back' : '')}
            role={it.checked == null ? 'menuitem' : it.radio ? 'menuitemradio' : 'menuitemcheckbox'} aria-label={it.ariaLabel}
            aria-checked={it.checked} aria-disabled={it.disabled || undefined}
            aria-haspopup={it.submenu ? 'menu' : undefined} aria-expanded={it.submenu ? subAt === i : undefined}
            onMouseEnter={() => {
              clearTimeout(intent.current)
              const enter = () => {
                if (it.disabled) { setNested(null); return }
                move(i, true)
                if (it.submenu && !inline) openSub(i, true)
              }
              if (subAt === i) return
              if (sub && !inline) intent.current = setTimeout(enter, 150)
              else enter()
            }}
            onMouseDown={e => { e.preventDefault(); if (inline) focus() }} onClick={e => press(i, e.detail)}>
            {checkboxes && it.checked != null && <span className="menu-checkbox" data-on={it.checked || undefined}>{it.checked && <Icon name="check" size={10} />}</span>}
            {it.iconNode ? <span className="menu-node" aria-hidden="true">{it.iconNode}</span> : it.icon && <Icon name={it.icon} />}
            {typeof it.label === 'string' ? <CutText className={'menu-item-label' + (oneLine ? '' : ' wraps')}>{it.label}</CutText> : <span className="menu-item-label">{it.label}</span>}
            <span className="trail">
              {typeof it.trail === 'string' && it.trail ? <CutText className="menu-trail-text">{it.trail}</CutText> : it.trail}
              {it.switch ? <ToggleMark on={it.checked} /> : it.checked && !checkboxes && <Icon name="check" size={16} className="menu-check" />}
              {it.shortcut && <Keys keys={it.shortcut} kind="plain" />}
              {it.submenu && <Icon name="caretRight" />}
            </span>
          </div>)}
      </div>
      {search && list.length === 0 && <div className="menu-label" role="status">No results</div>}
      {footer && <div className="menu-around">{footer}</div>}
      {sub && !lost && list[subAt]?.submenu && (
        <Menu key={sub.row.key} parent anchor={sub.el} side="right" gap={6} label={nameOf(list[subAt]!)} onComplete={inline ? () => { setNested(null); focus(); onComplete?.() } : onComplete}
          onClose={() => { setNested(null); focus() }} items={list[subAt]!.submenu} onEnter={() => clearTimeout(intent.current)}
          width={list[subAt]!.submenuWidth || 184} search={list[subAt]!.submenuSearch} {...list[subAt]!.submenuProps} />
      )}
    </div>
  )
  if (inline) return <div className={'menu-inline ' + (className || '')} style={fit(width, '100%')}>{content}</div>
  const shownLevel = level ? (
    <Menu key={'level-' + drill?.key} back={{ label: level.label, menu: name }} label={nameOf(level)} onComplete={onComplete}
      onClose={() => { swap(null, -1); setChosen(drill) }} items={level.submenu}
      width={level.submenuWidth || 184} search={level.submenuSearch} {...level.submenuProps} />
  ) : content
  const staged = <div className="menu-stage" ref={stage}>{shownLevel}</div>
  if (back) return staged
  return (
    <Popover anchor={anchor} onClose={onClose} align={align} side={side} gap={gap} offset={offset}
      style={fit(level ? Math.max(width ?? 0, level.submenuWidth || 184) : width, room, opened)}
      className={'menu-popup' + (parent ? ' menu-flyout' : '') + (className ? ' ' + className : '')} role="presentation">
      {staged}
    </Popover>
  )
}
