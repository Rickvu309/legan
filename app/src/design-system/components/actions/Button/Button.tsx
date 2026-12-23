import { forwardRef, type ButtonHTMLAttributes, type ForwardedRef, type HTMLAttributeAnchorTarget, type HTMLAttributeReferrerPolicy, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { useDesignSystem } from '../../../provider/DesignSystemProvider.tsx'
import { Keys } from '../../data-display/Kbd/Kbd.tsx'
import { Spinner } from '../../feedback/Spinner/Spinner.tsx'
import './Button.css'

export type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLElement>, 'type'> {
  kind?: ButtonKind
  variant?: ButtonKind
  size?: ButtonSize
  icon?: string
  kbd?: string
  children?: ReactNode
  loading?: boolean
  disabled?: boolean
  disabledReason?: string | null | undefined
  href?: string
  to?: string
  type?: 'button' | 'submit' | 'reset'
  className?: string
  target?: HTMLAttributeAnchorTarget
  rel?: string
  referrerPolicy?: HTMLAttributeReferrerPolicy
  download?: string | boolean
}

export const Button = forwardRef(function Button({
  kind = 'secondary', variant, size = 'md', icon, kbd, children, loading = false, disabledReason, disabled, href: hrefProp, to, type = 'button', className = '', ...props
}: ButtonProps, ref: ForwardedRef<HTMLElement>) {
  const { routeHref } = useDesignSystem()
  const emphasis = variant ?? kind
  const href = hrefProp ?? (to != null ? routeHref(to) : undefined)
  const Tag = href != null ? 'a' : 'button'
  const reason = !loading && disabledReason
  const blocked = disabled || loading || !!reason
  const control = Tag === 'a'
    ? { href: blocked ? undefined : href, 'aria-disabled': blocked || undefined, role: blocked ? 'link' : undefined }
    : reason ? { type: 'button' as const, 'aria-disabled': true, 'aria-description': reason } : { type, disabled: blocked }
  return (
    <Tag {...control} ref={ref as ForwardedRef<HTMLAnchorElement & HTMLButtonElement>} className={`btn ${emphasis} ${size} ${className}`}
      aria-busy={loading || undefined} {...props} onClick={reason ? e => { e.preventDefault(); e.stopPropagation() } : blocked ? undefined : props.onClick}>
      {loading ? <Spinner size="sm" tone="inherit" /> : icon && <Icon name={icon} />}
      {children}
      {kbd && <Keys keys={kbd} kind={['primary', 'danger'].includes(emphasis) ? 'on-accent' : ''} />}
    </Tag>
  )
})
