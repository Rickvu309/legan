import { cloneElement, isValidElement, useCallback, useEffect, useRef } from 'react'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Menu } from '../Menu/Menu.jsx'
import { usePopover } from '../Popover/Popover.jsx'
import './ActionMenu.css'

const stop = event => event.stopPropagation()

export function ActionMenu({
  items, label = 'More actions', icon = 'more', size = 'sm', align = 'end', side, width = 200,
  search, placeholder, onOpenChange, children, ref, ...trigger
}) {
  const pop = usePopover()
  const forwarded = useRef(ref)
  forwarded.current = ref
  const attach = useCallback(node => {
    pop.ref.current = node
    const target = forwarded.current
    if (typeof target === 'function') target(node)
    else if (target) target.current = node
  }, [pop.ref])
  const report = useRef(onOpenChange)
  report.current = onOpenChange
  const reported = useRef(pop.open)
  useEffect(() => {
    if (reported.current === pop.open) return
    reported.current = pop.open
    report.current?.(pop.open)
  }, [pop.open])

  const toggle = event => {
    event?.stopPropagation()
    pop.toggle()
  }
  const props = { ref: attach, 'aria-haspopup': 'menu', 'aria-expanded': pop.open, onClick: toggle }

  let control
  if (typeof children === 'function') {
    control = children({ ...props, open: pop.open, close: pop.close })
  } else if (isValidElement(children)) {
    control = cloneElement(children, {
      ...props,
      onClick: event => {
        children.props.onClick?.(event)
        if (!event.defaultPrevented) toggle(event)
      },
    })
  } else {
    control = <IconButton {...trigger} {...props} icon={icon} size={size} label={label} />
  }

  return (
    <>
      {control}
      {pop.open && (
        <span className="action-menu-layer" onClick={stop}>
          <Menu anchor={pop.anchor} onClose={pop.close} align={align} side={side} width={width} label={label}
            items={typeof items === 'function' ? items() : items} search={search} placeholder={placeholder} />
        </span>
      )}
    </>
  )
}
