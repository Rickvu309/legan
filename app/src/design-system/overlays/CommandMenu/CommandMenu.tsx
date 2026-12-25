import { Input } from '../../components/forms/Input/Input.tsx'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons/Icon.tsx'
import { Keys, type ShortcutKeys } from '../../components/data-display/Kbd/Kbd.tsx'
import { useLayer } from '../layers.ts'
import { useInstant } from '../modality.ts'
import './CommandMenu.css'

export interface CommandShortcutProps {
  keys: ShortcutKeys
}

export function CommandShortcut({ keys }: CommandShortcutProps) {
  return <span className="cmdm-keys"><Keys keys={keys} /></span>
}

export interface CommandItem {
  id?: string
  label: string
  group?: string
  keywords?: string[]
  icon?: string
  iconNode?: ReactNode
  content?: ReactNode
  shortcut?: ShortcutKeys
  danger?: boolean
  onSelect?: () => void
  children?: CommandItem[]
  placeholder?: string
  fillSearch?: string
}

interface CommandGroup {
  key: string
  items: CommandItem[]
}

const matches = (it: CommandItem, t: string) => [it.label, it.group, ...(it.keywords || [])].some(s => s && String(s).toLowerCase().includes(t))

function groupItems(list: CommandItem[]) {
  const groups: CommandGroup[] = []
  for (const it of list) {
    const key = it.group || ''
    let g = groups.find(x => x.key === key)
    if (!g) { g = { key, items: [] }; key ? groups.push(g) : groups.unshift(g) }
    g.items.push(it)
  }
  return groups
}

export interface CommandMenuProps {
  open?: boolean
  onClose?: () => void
  items?: CommandItem[]
  placeholder?: string
  context?: ReactNode
  emptyText?: ReactNode
  fallback?: (query: string) => CommandItem & { hint?: string }
  inline?: boolean
  className?: string
  label?: string
  filter?: boolean
  toolbar?: ReactNode
  onQueryChange?: (query: string) => void
}

export function CommandMenu({ open, onClose, items = [], placeholder = 'Type a command or search…', context, emptyText = 'No matching commands', fallback, inline = false, className = '', label = 'Command menu', filter = true, toolbar, onQueryChange }: CommandMenuProps) {
  const [stack, setStack] = useState<CommandItem[]>([])
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const instant = useInstant()

  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) { setStack([]); setQ(''); setActive(0) }
  }
  useLayoutEffect(() => { setActive(0) }, [q, stack.length, items])
  const panelRef = useRef<HTMLDivElement>(null)
  useLayer(panelRef, { active: open && !inline, modal: true, onDismiss: onClose, initialFocus: input })

  const page = stack[stack.length - 1]
  const level = page ? page.children! : items
  const flat = useMemo(() => {
    const t = q.trim().toLowerCase()
    const list = t && filter ? level.filter(it => matches(it, t)) : level
    return groupItems(list).flatMap(g => g.items)
  }, [level, q, filter])
  const groups = useMemo(() => groupItems(flat), [flat])
  const last = !page && !flat.length && q.trim() ? fallback?.(q.trim()) : undefined

  useEffect(() => {
    const list = listRef.current
    const option = list?.querySelector('[aria-selected=true]')
    if (!option) return
    if (active === 0) {
      list!.scrollTop = 0
      return
    }
    const row = option.getBoundingClientRect()
    const bounds = list!.getBoundingClientRect()
    if (row.top < bounds.top) list!.scrollTop += row.top - bounds.top
    else if (row.bottom > bounds.bottom) list!.scrollTop += row.bottom - bounds.bottom
  }, [active, flat])

  if (!open) return null

  const search = (query: string) => { setQ(query); onQueryChange?.(query) }
  const push = (it: CommandItem) => { setStack(s => [...s, it]); search('') }
  const pop = () => { setStack(s => s.slice(0, -1)); search('') }
  const run = (it: CommandItem | undefined) => {
    if (!it) return
    if (it.children?.length) return push(it)
    if (it.fillSearch) {
      it.onSelect?.()
      search(it.fillSearch)
      input.current?.focus()
      return
    }
    it.onSelect?.()
    onClose?.()
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!flat.length) return
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive(a => (a + step + flat.length) % flat.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(flat[active] ?? last)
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
  const optionId = (i: number) => `${id}-opt-${i}`
  let index = -1
  const panel = (
    <div ref={panelRef} className={'cmdm' + (inline ? ' cmdm-inline' : '') + (className ? ' ' + className : '')}
      role="dialog" aria-modal={inline ? undefined : 'true'} aria-label={label}
      data-instant={(!inline && instant) || undefined}
      onKeyDown={onKey} onMouseDown={e => { if (e.target !== input.current) e.preventDefault() }}>
      {chips.length > 0 && (
        <div className="cmdm-crumbs">
          {chips.map((c, i) => <span key={i} className="cmdm-chip">{c}</span>)}
        </div>
      )}
      <Input bare ref={input} className="cmdm-input" value={q} onChange={e => search(e.target.value)}
        placeholder={page?.placeholder ?? placeholder} aria-label={page?.placeholder ?? placeholder}
        role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={flat.length || last ? optionId(active) : undefined} autoComplete="off" spellCheck={false} />
      {toolbar}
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
                  {it.content ?? <span className="cmdm-label">{it.label}</span>}
                  {it.shortcut && <CommandShortcut keys={it.shortcut} />}
                  {(it.children?.length ?? 0) > 0 && !it.shortcut && <Icon name="caretRight" className="cmdm-caret" />}
                </div>
              )
            })}
          </div>
        ))}
        {last && (
          <div id={optionId(0)} role="option" aria-selected className="cmdm-item active" onMouseDown={e => e.preventDefault()} onClick={() => run(last)}>
            <span className="cmdm-icon">{last.icon && <Icon name={last.icon} />}</span>
            <span>{last.label}</span>
            {last.hint && <span className="cmdm-label cmdm-hint">{last.hint}</span>}
          </div>
        )}
        {flat.length === 0 && !last && <div className="cmdm-empty" role="status"><span className="cmdm-icon"><Icon name="search" /></span>{emptyText}</div>}
      </div>
    </div>
  )

  if (inline) return panel
  return createPortal(
    <div className="cmdm-scrim" data-instant={instant || undefined} onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      {panel}
    </div>, document.body)
}
