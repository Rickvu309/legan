import { useEffect, type ComponentProps, type ReactNode } from 'react'
import { Kbd, Menu, useHotkey, usePopover } from '../../../design-system/index.ts'

type MenuProps = ComponentProps<typeof Menu>
type PickItem = Extract<NonNullable<MenuProps['items']>, unknown[]>[number]
type PickControl = ReturnType<typeof usePopover<HTMLButtonElement>>

const ChordKeys = ({ keys }: { keys: string }) => (
  <span className="keys ws-chord">{keys.split(' ').map((k, i) => [i > 0 && <span key={'t' + i} className="keys-then">then</span>, <Kbd key={k + i} kind="plain">{k}</Kbd>])}</span>
)

type PickOptions = { hotkey?: string | undefined; numberKeys?: boolean | undefined; disabled?: boolean | undefined }

export function usePick(items: PickItem[], { hotkey, numberKeys, disabled }: PickOptions = {}): PickControl {
  const p = usePopover<HTMLButtonElement>()
  useHotkey(hotkey || '', () => p.show(), { enabled: !!hotkey && !disabled })
  useEffect(() => {
    if (!p.open || !numberKeys) return
    const pickByNumber = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !/^[0-9]$/.test(e.key)) return
      const list = items.filter(it => !it.separator && !it.header)
      const item = list.some(it => it.shortcut) ? list.find(it => it.shortcut === e.key) : list[+e.key - 1]
      if (!item || item.disabled) return
      e.preventDefault()
      e.stopPropagation()
      item.onSelect?.()
      if (!item.keepOpen) p.close()
    }
    window.addEventListener('keydown', pickByNumber, true)
    return () => window.removeEventListener('keydown', pickByNumber, true)
  }, [p.open, numberKeys, items, p.close])
  return p
}

type PickMenuProps = {
  pick: PickControl
  items: PickItem[]
  width?: number
  search?: boolean
  placeholder?: string
  align?: MenuProps['align']
  searchShortcut?: string
  menuClassName?: string
}

export const PickMenu = ({ pick, items, width = 200, search, placeholder, align, searchShortcut, menuClassName }: PickMenuProps) => pick.open && (
  <Menu anchor={pick.anchor} onClose={pick.close} items={items} width={width} search={search} placeholder={placeholder} align={align}
    className={menuClassName} searchShortcut={(searchShortcut && <ChordKeys keys={searchShortcut} />) as unknown as MenuProps['searchShortcut']} />
)

type PickButtonProps = Omit<PickMenuProps, 'pick'> & PickOptions & {
  children?: ReactNode
  className?: string
  label?: string
}

export function PickButton({ items, children, className = '', label, disabled, hotkey, numberKeys, ...menu }: PickButtonProps) {
  const p = usePick(items, { hotkey, numberKeys, disabled })
  return (
    <>
      <button type="button" ref={p.ref} className={'ws-pick ' + className} aria-haspopup="menu" aria-expanded={p.open} disabled={disabled} onClick={p.toggle}>
        {label && <span className="sr-only">{label} </span>}{children}
      </button>
      <PickMenu pick={p} items={items} {...menu} />
    </>
  )
}
