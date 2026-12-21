import { cloneElement, isValidElement, useCallback, useEffect, useRef, type MouseEvent, type MouseEventHandler, type ReactElement, type ReactNode, type Ref } from 'react'
import { IconButton, type IconButtonProps, type IconButtonSize } from '../../components/actions/IconButton/IconButton.tsx'
import { Menu, type MenuItem, type MenuProps } from '../Menu/Menu.tsx'
import { usePopover } from '../Popover/Popover.tsx'
import './ActionMenu.css'

const stop = (event: MouseEvent) => event.stopPropagation()

export interface ActionMenuTrigger {
  ref: (node: HTMLElement | null) => void
  'aria-haspopup': 'menu'
  'aria-expanded': boolean
  onClick: (event?: MouseEvent<HTMLElement>) => void
  open: boolean
  close: () => void
}

export interface ActionMenuTriggerElementProps {
  onClick?: MouseEventHandler<HTMLElement>
}

export interface ActionMenuProps extends Omit<IconButtonProps, 'children' | 'icon' | 'label' | 'size' | 'align' | 'side' | 'placeholder'> {
  items?: MenuItem[] | (() => MenuItem[])
  label?: string
  icon?: string
  size?: IconButtonSize
  align?: MenuProps['align']
  side?: MenuProps['side']
  width?: MenuProps['width']
  search?: boolean
  placeholder?: string
  onOpenChange?: (open: boolean) => void
  children?: ReactElement<ActionMenuTriggerElementProps> | ((trigger: ActionMenuTrigger) => ReactNode)
  ref?: Ref<HTMLElement>
}

export function ActionMenu({
  items, label = 'More actions', icon = 'more', size = 'sm', align = 'end', side, width = 200,
  search, placeholder, onOpenChange, children, ref, ...trigger
}: ActionMenuProps) {
  const pop = usePopover()
  const forwarded = useRef(ref)
  forwarded.current = ref
  const attach = useCallback((node: HTMLElement | null) => {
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

  const toggle = (event?: MouseEvent<HTMLElement>) => {
    event?.stopPropagation()
    pop.toggle()
  }
  const props = { ref: attach, 'aria-haspopup': 'menu' as const, 'aria-expanded': pop.open, onClick: toggle }

  let control: ReactNode
  if (typeof children === 'function') {
    control = children({ ...props, open: pop.open, close: pop.close })
  } else if (isValidElement<ActionMenuTriggerElementProps>(children)) {
    control = cloneElement(children, {
      ...props,
      onClick: (event: MouseEvent<HTMLElement>) => {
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
