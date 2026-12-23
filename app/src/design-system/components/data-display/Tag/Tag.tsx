import { forwardRef, type ElementType, type ForwardedRef, type HTMLAttributes, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import type { Tone } from '../../../tokens/contrast.ts'
import './Tag.css'

export type { Tone }

export interface TagProps extends HTMLAttributes<HTMLElement> {
  tone?: Tone
  icon?: string
  iconNode?: ReactNode
  as?: ElementType
  children?: ReactNode
  className?: string
}

export const Tag = forwardRef(function Tag({ tone = 'neutral', icon, iconNode, as: Root = 'span', children, className = '', ...rest }: TagProps, ref: ForwardedRef<HTMLElement>) {
  return (
    <Root type={Root === 'button' ? 'button' : undefined} ref={ref} className={`tag tone-${tone} ${iconNode || icon ? 'has-icon ' : ''}${className}`} {...rest}>
      {iconNode ?? (icon && <Icon name={icon} size={12} />)}
      <span className="tag-label">{children}</span>
    </Root>
  )
})
