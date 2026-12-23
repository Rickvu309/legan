import { useContext, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { Icon, registerIcons } from '../../../icons/Icon.tsx'
import { Menu, type MenuItem } from '../../../overlays/Menu/Menu.tsx'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.tsx'
import type { ShortcutKeys } from '../../data-display/Kbd/Kbd.tsx'
import { Button } from '../Button/Button.tsx'
import { IconButton } from '../IconButton/IconButton.tsx'
import { BarContext, createBar, STOP, useToolbarItem, type ToolbarBar, type ToolbarEntry } from './bar/bar.ts'
import { documentIcons } from './document-icons.ts'
import { useDropdown, type Dropdown } from './bar/useDropdown.ts'
import './Toolbar.css'

registerIcons(documentIcons)

export interface ToolbarProps {
  label: string
  children: ReactNode
  end?: ReactNode
}

export interface ToolbarGroupProps {
  label?: string
  children: ReactNode
  keep?: boolean
}

export interface ToolbarButtonProps {
  icon: string
  label: string
  keys?: ShortcutKeys
  pressed?: boolean
  disabled?: boolean
  onClick?: () => void
  menu?: MenuItem[]
}

export interface ToolbarSelectOption {
  value: string
  label: string
  icon?: string
}

export interface ToolbarSelectProps {
  label: string
  value: string
  onChange: (value: string) => void
  options: ToolbarSelectOption[]
  shrink?: boolean
  width?: number
}

const stop = { [STOP]: '', tabIndex: -1 }
const MENU_WIDTH = 200
const spaced = (keys: ShortcutKeys | undefined) => typeof keys === 'string' ? keys.replace(/([⌘⇧⌥⌃])(?=[^\s])/g, '$1 ') : keys

export function Toolbar({ label, children, end }: ToolbarProps) {
  const root = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLSpanElement>(null)
  const tail = useRef<HTMLDivElement>(null)
  const drop = useDropdown(more)
  const leave = useRef(drop.leave)
  leave.current = drop.leave
  const [bar] = useState(() => createBar(root, more, tail, leave))
  useLayoutEffect(() => bar.attach(), [bar])
  const hasEnd = end != null && end !== false
  useLayoutEffect(() => { bar.update() }, [bar, hasEnd])

  const keepFocus = (event: MouseEvent) => {
    if (!(event.target as Element).closest('input, textarea, [contenteditable=true]')) event.preventDefault()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = (event.target as Element).closest<HTMLElement>(`[${STOP}]`)
    if (!from || !root.current!.contains(from) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    const all = bar.stops()
    const at = all.indexOf(from)
    const to = event.key === 'ArrowRight' ? all[(at + 1) % all.length] : event.key === 'ArrowLeft' ? all.at(at - 1)
      : event.key === 'Home' ? all[0] : event.key === 'End' ? all.at(-1) : undefined
    if (!to) return
    event.preventDefault()
    to.focus()
  }
  return (
    <BarContext value={bar}>
      <div ref={root} role="toolbar" aria-label={label} className="toolbar" onMouseDown={keepFocus} onKeyDown={onKeyDown}
        onFocus={event => { if (event.target.hasAttribute(STOP) && root.current!.contains(event.target)) bar.settle(event.target) }}>
        {children}
        <span ref={more} className="toolbar-more">
          <IconButton {...stop} icon="more" label="More tools" aria-haspopup="menu" aria-expanded={drop.open} onClick={drop.toggle} onKeyDown={drop.onKeyDown} />
          {drop.open && <FoldedMenu bar={bar} drop={drop} />}
        </span>
        <div ref={tail} className="toolbar-end">{end}</div>
      </div>
    </BarContext>
  )
}

function FoldedMenu({ bar, drop }: { bar: ToolbarBar, drop: Dropdown }) {
  const [, refresh] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    bar.watch(refresh)
    return () => bar.watch(null)
  }, [bar])
  return <Menu anchor={drop.anchor} onClose={drop.close} label="More tools" width={MENU_WIDTH} items={drop.handBack(bar.folded())} />
}

export function ToolbarGroup({ label, children, keep }: ToolbarGroupProps) {
  const bar = useContext(BarContext)
  const node = useRef<HTMLDivElement>(null)
  if (!bar) throw new Error('A toolbar group needs a Toolbar around it')
  useLayoutEffect(() => bar.group(node.current!), [bar])
  useLayoutEffect(() => { bar.update() }, [bar, keep])
  return <div ref={node} role={label ? 'group' : undefined} aria-label={label} className="toolbar-group" data-keep={keep ? '' : undefined}>{children}</div>
}

function useItem(describe: ToolbarEntry['describe'], size: string, state: string): { node: RefObject<HTMLSpanElement | null>, drop: Dropdown } {
  const node = useRef<HTMLSpanElement>(null)
  const drop = useDropdown(node)
  useToolbarItem(node, { describe, leave: drop.leave }, size, state)
  return { node, drop }
}

export function ToolbarButton({ icon, label, keys, pressed, disabled, onClick, menu }: ToolbarButtonProps) {
  const shortcut = spaced(keys)
  const { node, drop } = useItem(
    () => ({ label, icon, shortcut, checked: menu ? undefined : pressed, disabled, submenu: menu, onSelect: onClick }),
    String(!!menu), [icon, label, pressed, disabled].join('\n'))
  const act = menu ? drop.toggle : onClick
  const opens = menu ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': drop.open, onKeyDown: disabled ? undefined : drop.onKeyDown } : {}
  return (
    <span ref={node} className="toolbar-item">
      <IconButton {...stop} {...opens} icon={icon} label={label} keys={shortcut} pressed={pressed} aria-disabled={disabled || undefined}
        onClick={disabled ? undefined : act}>
        {menu && <Icon name="chevronDown" className="toolbar-caret" />}
      </IconButton>
      {menu && drop.open && <Menu anchor={drop.anchor} onClose={drop.close} label={label} width={MENU_WIDTH} items={drop.handBack(menu)} />}
    </span>
  )
}

export function ToolbarSelect({ label, value, onChange, options, shrink, width }: ToolbarSelectProps) {
  const current = options.find(option => option.value === value)
  const text = current?.label ?? label
  const items = options.map((option): MenuItem => ({
    id: option.value, label: option.label, icon: option.icon, radio: true, checked: option.value === value,
    onSelect: () => { if (option.value !== value) onChange(option.value) },
  }))
  const shrinks = !!shrink && !!current?.icon
  const { node, drop } = useItem(
    () => ({ label, icon: current?.icon, trail: <span className="toolbar-folded-value">{text}</span>, submenu: items }),
    [text, current?.icon, shrinks, width, ...options.map(option => option.label)].join('\n'), value)
  return (
    <span ref={node} className={'toolbar-item toolbar-select' + (shrinks ? ' shrinks' : '')} style={width == null ? undefined : { '--toolbar-select-width': width + 'px' } as CSSProperties}>
      <Tooltip label={label}>
        <Button {...stop} kind={shrink ? 'ghost' : 'secondary'} aria-label={`${label}: ${text}`} aria-haspopup="menu" aria-expanded={drop.open}
          onClick={drop.toggle} onKeyDown={drop.onKeyDown}>
          {current?.icon && <Icon name={current.icon} />}
          <span className="toolbar-select-label">
            <span className="toolbar-select-value">{text}</span>
            {width == null && !shrink && options.map(option => <span key={option.value} className="toolbar-select-size" data-label={option.label} aria-hidden="true" />)}
          </span>
          <Icon name="chevronDown" className="toolbar-caret" />
        </Button>
      </Tooltip>
      {drop.open && <Menu anchor={drop.anchor} onClose={drop.close} label={label} align={shrink ? 'end' : 'start'} width={Math.max(width ?? 0, MENU_WIDTH)} items={drop.handBack(items)} />}
    </span>
  )
}
