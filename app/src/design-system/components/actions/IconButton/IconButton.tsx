import { forwardRef, type ComponentPropsWithoutRef, type ForwardedRef, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { Tooltip, type TooltipProps } from '../../../overlays/Tooltip/Tooltip.tsx'
import type { ShortcutKeys } from '../../data-display/Kbd/Kbd.tsx'
import './IconButton.css'

export type IconButtonKind = 'ghost' | 'secondary' | 'tinted'
export type IconButtonSize = 'xs' | 'sm' | 'md' | 'lg'

export interface IconButtonProps extends ComponentPropsWithoutRef<'button'> {
  disabledReason?: string | undefined
  icon?: string
  label?: string
  keys?: ShortcutKeys
  kind?: IconButtonKind
  variant?: IconButtonKind
  size?: IconButtonSize
  tone?: 'inherit'
  pressed?: boolean
  count?: number
  countLabel?: string
  tooltip?: ReactNode
  align?: TooltipProps['align']
  side?: TooltipProps['side']
  className?: string
  children?: ReactNode
}

export const IconButton = forwardRef(function IconButton({ disabledReason, icon, label, keys, kind = 'ghost', variant, size = 'md', tone, pressed, count = 0, countLabel = 'active', tooltip, align, side, className = '', children, ...rest }: IconButtonProps, ref: ForwardedRef<HTMLButtonElement>) {
  const name = label && count > 0 ? `${label}, ${count} ${countLabel}` : label
  const b = (
    <button type="button" ref={ref} className={`icon-btn ${variant ?? kind} ${size} ${tone === 'inherit' ? 'inherit ' : ''}${count > 0 ? 'has-count ' : ''}${className}`} aria-label={name} aria-pressed={pressed} {...rest} {...(disabledReason && { disabled: false, 'aria-disabled': true, 'aria-description': disabledReason, onClick: (event: React.MouseEvent) => { event.preventDefault(); event.stopPropagation() } })}>
      {icon && <Icon name={icon} />}{children}
      {count > 0 && <span className="icon-btn-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </button>
  )
  return label ? <Tooltip tap={!!disabledReason} label={disabledReason ?? tooltip ?? label} keys={keys} align={align} side={side}>{b}</Tooltip> : b
})
