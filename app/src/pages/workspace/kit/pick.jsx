import { useEffect } from 'react'
import { Kbd, Menu, useHotkey, usePopover } from '../../../design-system'

const ChordKeys = ({ keys }) => (
  <span className="keys ws-chord">{keys.split(' ').map((k, i) => [i > 0 && <span key={'t' + i} className="keys-then">then</span>, <Kbd key={k + i} kind="plain">{k}</Kbd>])}</span>
)

export function usePick(items, { hotkey, numberKeys, disabled } = {}) {
  const p = usePopover()
  useHotkey(hotkey || '', () => p.show(), { enabled: !!hotkey && !disabled })
  useEffect(() => {
    if (!p.open || !numberKeys) return
    const pickByNumber = e => {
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

export const PickMenu = ({ pick, items, width = 200, search, placeholder, align, searchShortcut, menuClassName }) => pick.open && (
  <Menu anchor={pick.anchor} onClose={pick.close} items={items} width={width} search={search} placeholder={placeholder} align={align}
    className={menuClassName} searchShortcut={searchShortcut && <ChordKeys keys={searchShortcut} />} />
)

export function PickButton({ items, children, className = '', label, disabled, hotkey, numberKeys, ...menu }) {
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
