import { forwardRef } from 'react'
import { Icon } from '../../../icons/Icon.jsx'
import { useDesignSystem } from '../../../provider/DesignSystemProvider.jsx'
import { Kbd } from '../../data-display/Kbd/Kbd.jsx'
import { Spinner } from '../../feedback/Spinner/Spinner.jsx'
import './Button.css'

export const Button = forwardRef(function Button({
  kind = 'secondary', variant, size = 'md', icon, kbd, children, loading = false, disabled, href: hrefProp, to, type = 'button', className = '', ...props
}, ref) {
  const { routeHref } = useDesignSystem()
  const emphasis = variant ?? kind
  const href = hrefProp ?? (to != null ? routeHref(to) : undefined)
  const Tag = href != null ? 'a' : 'button'
  const blocked = disabled || loading
  const control = Tag === 'a'
    ? { href: blocked ? undefined : href, 'aria-disabled': blocked || undefined, role: blocked ? 'link' : undefined }
    : { type, disabled: blocked }
  return (
    <Tag {...control} ref={ref} className={`btn ${emphasis} ${size} ${className}`}
      aria-busy={loading || undefined} {...props} onClick={blocked ? undefined : props.onClick}>
      {loading ? <Spinner size="sm" tone="inherit" /> : icon && <Icon name={icon} />}
      {children}
      {kbd && <Kbd kind={['primary', 'danger'].includes(emphasis) ? 'on-accent' : ''}>{kbd}</Kbd>}
    </Tag>
  )
})
