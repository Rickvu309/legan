import { Input } from '../../components/forms/Input/Input.jsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons/Icon.jsx'
import { Kbd } from '../../components/data-display/Kbd/Kbd.jsx'
import { useLayer } from '../layers.js'
import { useInstant } from '../modality.js'
import './CommandMenu.css'

/* ---------- CommandMenu: Linear's ⌘K command palette ---------- */

// 'C', 'Alt C', '⌘ K' or a chord like 'N then P'
export function CommandShortcut({ keys }) {
  const tokens = Array.isArray(keys) ? keys : String(keys).trim().split(/\s+/)
  return (
    <span className="cmdm-keys">
      {tokens.map((k, i) => /^then$/i.test(k)
        ? <span key={i} className="cmdm-then">then</span>
        : <Kbd key={i}>{k}</Kbd>)}
    </span>
  )
}

const matches = (it, t) => [it.label, it.group, ...(it.keywords || [])].some(s => s && String(s).toLowerCase().includes(t))

// group items in order of first appearance; items without a group come first, without a heading
function groupItems(list) {
  const groups = []
  for (const it of list) {
    const key = it.group || ''
    let g = groups.find(x => x.key === key)
    if (!g) { g = { key, items: [] }; key ? groups.push(g) : groups.unshift(g) }
    g.items.push(it)
  }
  return groups
}

// items: [{ id, label, group, icon, iconNode, shortcut, keywords, children, placeholder, onSelect, danger }]
export function CommandMenu({ open, onClose, items = [], placeholder = 'Type a command or search…', context, emptyText = 'No matching commands', inline = false, className = '' }) {
  const [stack, setStack] = useState([])
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef(null)
  const listRef = useRef(null)
  const id = useId()
  const instant = useInstant()

  // every open starts at the root with an empty query
  useEffect(() => { if (open) { setStack([]); setQ(''); setActive(0) } }, [open])
  const panelRef = useRef(null)
  useLayer(panelRef, { active: open && !inline, modal: true, onDismiss: onClose, initialFocus: input })

  const page = stack[stack.length - 1]
  const level = page ? page.children : items
  const flat = useMemo(() => {
    const t = q.trim().toLowerCase()
    const list = t ? level.filter(it => matches(it, t)) : level
    return groupItems(list).flatMap(g => g.items)
  }, [level, q])
  const groups = useMemo(() => groupItems(flat), [flat])

  useEffect(() => { setActive(0) }, [q, stack.length])
  useEffect(() => {
    // Keep the highlighted option visible without also scrolling the host page.
    const list = listRef.current
    const option = list?.querySelector('[aria-selected=true]')
    if (!option) return
    if (active === 0) {
      list.scrollTop = 0
      return
    }
    const row = option.getBoundingClientRect()
    const bounds = list.getBoundingClientRect()
    if (row.top < bounds.top) list.scrollTop += row.top - bounds.top
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom
  }, [active, flat])

  if (!open) return null

  const push = it => { setStack(s => [...s, it]); setQ('') }
  const pop = () => { setStack(s => s.slice(0, -1)); setQ('') }
  const run = it => {
    if (!it) return
    if (it.children?.length) return push(it)
    it.onSelect?.()
    onClose?.()
  }
  const onKey = e => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!flat.length) return
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive(a => (a + step + flat.length) % flat.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(flat[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (stack.length) pop()
      else onClose?.()
    } else if (e.key === 'Backspace' && !q && stack.length) {
      e.preventDefault()
      pop()
    }
  }

  const chips = [context, ...stack.map(p => p.label)].filter(Boolean)
  const optionId = i => `${id}-opt-${i}`
  let index = -1
  const panel = (
    <div ref={panelRef} className={'cmdm' + (inline ? ' cmdm-inline' : '') + (className ? ' ' + className : '')}
      role="dialog" aria-modal={inline ? undefined : 'true'} aria-label="Command menu"
      data-instant={(!inline && instant) || undefined}
      onKeyDown={onKey} onMouseDown={e => { if (e.target !== input.current) e.preventDefault() }}>
      {chips.length > 0 && (
        <div className="cmdm-crumbs">
          {chips.map((c, i) => <span key={i} className="cmdm-chip">{c}</span>)}
        </div>
      )}
      <Input bare ref={input} className="cmdm-input" value={q} onChange={e => setQ(e.target.value)}
        placeholder={page?.placeholder ?? placeholder} aria-label={page?.placeholder ?? placeholder}
        role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={flat.length ? optionId(active) : undefined} autoComplete="off" spellCheck={false} />
      <div ref={listRef} id={`${id}-list`} className="cmdm-list" role="listbox" aria-label="Commands">
        {groups.map(g => (
          <div key={g.key || '_'} role="group" aria-label={g.key || undefined} className="cmdm-group">
            {g.key && <div className="cmdm-heading" aria-hidden="true">{g.key}</div>}
            {g.items.map(it => {
              const i = ++index
              return (
                <div key={it.id ?? it.label} id={optionId(i)} role="option" aria-selected={i === active}
                  className={'cmdm-item' + (i === active ? ' active' : '') + (it.danger ? ' danger' : '')}
                  onMouseMove={() => i !== active && setActive(i)}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => run(it)}>
                  <span className="cmdm-icon">{it.iconNode ?? (it.icon && <Icon name={it.icon} />)}</span>
                  <span className="cmdm-label">{it.label}</span>
                  {it.shortcut && <CommandShortcut keys={it.shortcut} />}
                  {it.children?.length > 0 && !it.shortcut && <Icon name="caretRight" className="cmdm-caret" />}
                </div>
              )
            })}
          </div>
        ))}
        {flat.length === 0 && <div className="cmdm-empty" role="status">{emptyText}</div>}
      </div>
    </div>
  )

  if (inline) return panel
  return createPortal(
    <div className="cmdm-scrim" data-instant={instant || undefined} onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      {panel}
    </div>, document.body)
}
