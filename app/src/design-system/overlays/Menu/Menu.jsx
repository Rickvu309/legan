import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Input } from '../../components/forms/Input/Input.jsx'
import { Keys, shortcutSteps } from '../../components/data-display/Kbd/Kbd.jsx'
import { Icon } from '../../icons/Icon.jsx'
import { Popover } from '../Popover/Popover.jsx'
import './Menu.css'

const KEYS = { '⌫': 'Backspace', '↵': 'Enter' }
// A sequence such as 'G then S' is only a hint here; the app binds it globally.
function matchesShortcut(shortcut, e) {
  const steps = shortcutSteps(shortcut)
  if (steps.length !== 1) return false
  const parts = [...steps[0]]
  const key = parts.pop()
  if (e.shiftKey !== parts.includes('⇧') || e.altKey !== parts.includes('⌥')) return false
  if (parts.includes('⌘') ? !(e.metaKey || e.ctrlKey) : e.metaKey || e.ctrlKey !== parts.includes('⌃')) return false
  if (KEYS[key]) return e.key === KEYS[key]
  return key.length === 1 && (e.code === 'Key' + key.toUpperCase() || e.code === 'Digit' + key || e.key.toLowerCase() === key.toLowerCase())
}

function titleOf(item) {
  return String(item.searchText ?? item.label ?? '').toLowerCase()
}

// The search field or menu keeps DOM focus. Active descendants can move past disabled rows and headings.
// An item with `submenu` opens a flyout beside it on hover, Enter, → or its shortcut. `submenuProps` passes Menu props
// to the flyout (search, placeholder, searchShortcut, checkboxes, create, emptyItem), so a property picker can open in place.
export function Menu({
  anchor, onClose, items = [], create, search = !!create, placeholder = 'Search…', align, side, gap, width = 240, footer, className,
  label, parent, onComplete = onClose, searchShortcut, emptyItem, inline = false, autoHighlight = !inline, checkboxes = false, onEnter,
}) {
  const id = useId()
  const box = useRef(null)
  const field = useRef(null)
  const typed = useRef({ text: '', time: 0 })
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [index, setIndex] = useState(null)
  const [sub, setSub] = useState(null)
  // A flyout lines its first row up with the row that opened it; a search field or heading sits above.
  const [offset, setOffset] = useState()
  // Moving toward an open flyout crosses other rows. Wait a moment before switching, and stop if the pointer arrives.
  const intent = useRef(null)
  useEffect(() => () => clearTimeout(intent.current), [])
  const query = q.trim().toLowerCase()
  const matches = query ? items.filter(i => !i.separator && !i.header && titleOf(i).includes(query)) : items
  const exact = query && matches.some(item => titleOf(item) === query)
  const list = creating && !exact ? [] : [...matches]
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
        setIndex(null)
        field.current?.focus()
      },
    })
  }
  if (!list.length && query && emptyItem) list.push(emptyItem(q.trim()))
  const enabled = list.flatMap((it, i) => !it.separator && !it.header && !it.disabled ? [i] : [])
  const highlightFirst = parent || (search && (autoHighlight || !!query))
  // Until you type, the menu opens on the current value, like Linear.
  const current = query ? undefined : enabled.find(i => list[i].checked)
  const active = enabled.includes(index) ? index : highlightFirst ? current ?? enabled[0] : undefined
  const activeId = active != null ? id + '-' + active : undefined
  const name = label || anchor?.getAttribute?.('aria-label') || anchor?.textContent?.trim() || 'Actions'
  const focus = () => (field.current || box.current)?.focus({ preventScroll: true })
  useLayoutEffect(() => { if (!inline) focus() }, [search, inline])
  useLayoutEffect(() => {
    if (activeId && !inline) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId, q, inline])
  useLayoutEffect(() => {
    if (!parent || inline) return
    const first = enabled.length ? document.getElementById(id + '-' + enabled[0]) : null
    if (first) setOffset(first.offsetTop)
  }, [parent, inline]) // measured once, so the flyout stays put while you type

  const move = (i, pointer = false) => {
    setSub(null)
    setIndex(i)
    if (!pointer || !inline) focus()
  }
  const openSub = i => {
    const el = document.getElementById(id + '-' + i)
    if (el && list[i]?.submenu && !list[i].disabled) setSub({ i, el })
  }
  const choose = i => {
    if (!enabled.includes(i)) return
    const item = list[i]
    if (item.submenu) return openSub(i)
    item.onSelect?.()
    if (!item.keepOpen) onComplete?.()
  }
  const onKey = e => {
    if (e.nativeEvent.isComposing || !e.currentTarget.contains(e.target)) return
    const at = enabled.indexOf(active)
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
    } else if (e.key === 'ArrowRight' && list[active]?.submenu) {
      e.preventDefault()
      openSub(active)
    } else if (e.key === 'ArrowLeft' && parent && !q) {
      e.preventDefault()
      onClose()
    } else {
      // A search menu takes row shortcuts (Linear's 1-7 and 0) until you type in the field.
      const hit = q ? undefined : enabled.find(i => list[i].shortcut && matchesShortcut(list[i].shortcut, e))
      if (hit != null) {
        e.preventDefault()
        choose(hit)
      } else if (!search && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        const time = Date.now()
        const text = (time - typed.current.time < 600 ? typed.current.text : '') + e.key.toLowerCase()
        typed.current = { time, text }
        const next = enabled.find(i => titleOf(list[i]).startsWith(text))
        if (next != null) move(next)
      }
    }
  }
  const content = (
    <div onKeyDown={onKey} onMouseEnter={onEnter}
      onBlur={event => {
        if (inline && !sub && !event.currentTarget.contains(event.relatedTarget)) setIndex(null)
      }}
      onMouseLeave={() => {
        if (inline && !sub && !box.current?.contains(document.activeElement) && field.current !== document.activeElement) setIndex(null)
      }}>
      {search && (
        <div className="menu-search">
          <Input bare ref={field} aria-label={prompt} aria-controls={id} aria-activedescendant={activeId}
            placeholder={prompt} value={q} autoComplete="off"
            onChange={e => { setQ(e.target.value); setIndex(null); setSub(null) }} />
          {searchShortcut && <Keys keys={searchShortcut} kind="plain" />}
        </div>
      )}
      <div id={id} ref={box} role="menu" aria-label={name} tabIndex={search ? undefined : inline ? 0 : -1}
        aria-activedescendant={search ? undefined : activeId} className="menu-list">
        {list.map((it, i) => it.separator ? <div key={'s' + i} className="menu-sep" role="separator" /> :
          it.header ? <div key={'h' + i} className="menu-label" role="presentation">{it.header}</div> :
          <div key={it.id ?? i} id={id + '-' + i}
            className={'menu-item' + (i === active ? ' active' : '') + (it.danger ? ' danger' : '')}
            role={it.checked == null ? 'menuitem' : it.radio ? 'menuitemradio' : 'menuitemcheckbox'}
            aria-checked={it.checked} aria-disabled={it.disabled || undefined}
            aria-haspopup={it.submenu ? 'menu' : undefined} aria-expanded={it.submenu ? sub?.i === i : undefined}
            onMouseEnter={() => {
              clearTimeout(intent.current)
              const enter = () => {
                if (it.disabled) { setSub(null); return }
                move(i, true)
                if (it.submenu && !inline) openSub(i)
              }
              if (sub?.i === i) return
              if (sub && !inline) intent.current = setTimeout(enter, 150)
              else enter()
            }}
            onMouseDown={e => { e.preventDefault(); if (inline) focus() }} onClick={() => choose(i)}>
            {checkboxes && it.checked != null && <span className="menu-checkbox" data-on={it.checked || undefined}>{it.checked && <Icon name="check" size={10} />}</span>}
            {it.iconNode ?? (it.icon && <Icon name={it.icon} />)}
            <span className="menu-item-label">{it.label}</span>
            <span className="trail">
              {it.trail}
              {it.checked && !checkboxes && <Icon name="check" size={16} className="menu-check" />}
              {it.shortcut && <Keys keys={it.shortcut} kind="plain" />}
              {it.submenu && <Icon name="caretRight" />}
            </span>
          </div>)}
      </div>
      {search && list.length === 0 && <div className="menu-label" role="status">No results</div>}
      {footer}
      {sub && list[sub.i]?.submenu && (
        <Menu key={sub.i} parent anchor={sub.el} side="right" gap={6} label={list[sub.i].label} onComplete={inline ? () => { setSub(null); focus(); onComplete?.() } : onComplete}
          onClose={() => { setSub(null); focus() }} items={list[sub.i].submenu} onEnter={() => clearTimeout(intent.current)}
          width={list[sub.i].submenuWidth || 184} search={list[sub.i].submenuSearch} {...list[sub.i].submenuProps} />
      )}
    </div>
  )
  if (inline) return <div className={'menu-inline ' + (className || '')} style={{ width }}>{content}</div>
  return (
    <Popover anchor={anchor} onClose={onClose} align={align} side={side} gap={gap} offset={offset} width={width}
      className={'menu-popup' + (parent ? ' menu-flyout' : '') + (className ? ' ' + className : '')} role="presentation">
      {content}
    </Popover>
  )
}
