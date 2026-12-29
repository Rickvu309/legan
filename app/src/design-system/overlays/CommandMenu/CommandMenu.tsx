import { Input } from '../../components/forms/Input/Input.tsx'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons/Icon.tsx'
import { Keys, type ShortcutKeys } from '../../components/data-display/Kbd/Kbd.tsx'
import { VirtualList, type VirtualListPosition } from '../../layout/VirtualList/VirtualList.tsx'
import { composing } from '../../hooks/composing.ts'
import { useCutTip } from '../../hooks/useCut.ts'
import { CutText, Tooltip } from '../Tooltip/Tooltip.tsx'
import { useLayer } from '../layers.ts'
import { useInstant } from '../modality.ts'
import { findCommands, startAt } from './command/search.ts'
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

const itemKey = (item: CommandItem) => item.id ?? item.label

interface ChosenRow {
  key: string
  nth: number
  of: number
  byKey: boolean
}

const rowsNamed = (rows: CommandItem[], key: string) => rows.flatMap((it, i) => itemKey(it) === key ? [i] : [])

function chooseRow(rows: CommandItem[], i: number, byKey: boolean): ChosenRow {
  const key = itemKey(rows[i]!)
  const named = rowsNamed(rows, key)
  return { key, nth: named.indexOf(i), of: named.length, byKey }
}

function placeOf(rows: CommandItem[], row: ChosenRow) {
  const named = rowsNamed(rows, row.key)
  return named.length === row.of ? named[row.nth]! : -1
}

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

function RowContent({ chosen, children }: { chosen: boolean; children: ReactNode }) {
  const [ref, tip] = useCutTip<HTMLSpanElement>(children)
  return <Tooltip label={tip} chosen={chosen}><span ref={ref} className="cmdm-content">{children}</span></Tooltip>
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
  const [chosen, setChosen] = useState<ChosenRow | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const id = useId()
  const instant = useInstant()

  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) { setStack([]); setQ(''); setChosen(null) }
  }
  const panelRef = useRef<HTMLDivElement>(null)
  useLayer(panelRef, { active: open && !inline, modal: true, onDismiss: onClose, initialFocus: input })

  const page = stack[stack.length - 1]
  const level = page ? page.children! : items
  const groups = useMemo(() => groupItems(filter ? findCommands(level, q.trim()) : level), [level, q, filter])
  const flat = useMemo(() => groups.flatMap(g => g.items), [groups])
  const windowed = useMemo(() => flat.length > VirtualList.threshold && flat.every(it => !it.group && it.content == null), [flat])
  const start = filter ? startAt(flat, q.trim()) : 0
  const active = chosen ? placeOf(flat, chosen) : start
  const byKey = !!chosen?.byKey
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

  const search = (query: string) => { setQ(query); setChosen(null); onQueryChange?.(query) }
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
    if (composing(e)) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!flat.length) return setChosen(null)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setChosen(row => {
        const at = row ? placeOf(flat, row) : start
        return chooseRow(flat, at < 0 && step < 0 ? flat.length - 1 : (at + step + flat.length) % flat.length, true)
      })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(flat[active] ?? (chosen ? undefined : last))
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
  const option = (it: CommandItem, i: number, position?: VirtualListPosition) => (
    <div {...position} key={itemKey(it)} id={optionId(i)} role="option" aria-selected={i === active}
      className={'cmdm-item' + (i === active ? ' active' : '') + (it.danger ? ' danger' : '')}
      onMouseMove={() => { if (!chosen || i !== active) setChosen(chooseRow(flat, i, false)) }}
      onMouseDown={e => e.preventDefault()}
      onClick={() => run(it)}>
      <span className="cmdm-icon">{it.iconNode ?? (it.icon && <Icon name={it.icon} />)}</span>
      {it.content == null ? <CutText className="cmdm-label" chosen={byKey && i === active}>{it.label}</CutText> : <RowContent chosen={byKey && i === active}>{it.content}</RowContent>}
      {it.shortcut && <CommandShortcut keys={it.shortcut} />}
      {(it.children?.length ?? 0) > 0 && !it.shortcut && <Icon name="caretRight" className="cmdm-caret" />}
    </div>
  )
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
        aria-activedescendant={flat[active] || (last && !chosen) ? optionId(active) : undefined} autoComplete="off" spellCheck={false} />
      {toolbar}
      <div ref={listRef} id={`${id}-list`} className="cmdm-list" role="listbox" aria-label="Commands">
        {windowed ? (
          <VirtualList role="group" className="cmdm-group" items={flat} itemKey={itemKey}
            activeKey={flat[active] && itemKey(flat[active])} renderItem={option} />
        ) : groups.map(g => (
          <div key={g.key || '_'} role="group" aria-label={g.key || undefined} className="cmdm-group">
            {g.key && <div className="cmdm-heading" aria-hidden="true"><CutText className="cmdm-heading-text">{g.key}</CutText></div>}
            {g.items.map(it => option(it, ++index))}
          </div>
        ))}
        {last && (
          <div id={optionId(0)} role="option" aria-selected={!chosen} className={'cmdm-item' + (chosen ? '' : ' active')} onMouseMove={() => setChosen(null)} onMouseDown={e => e.preventDefault()} onClick={() => run(last)}>
            <span className="cmdm-icon">{last.icon && <Icon name={last.icon} />}</span>
            <span>{last.label}</span>
            {last.hint && <CutText className="cmdm-label cmdm-hint">{last.hint}</CutText>}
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
