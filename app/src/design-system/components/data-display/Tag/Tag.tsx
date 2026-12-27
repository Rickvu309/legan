import { Children, forwardRef, useRef, type ElementType, type ForwardedRef, type HTMLAttributes, type ReactNode } from 'react'
import { Icon } from '../../../icons/Icon.tsx'
import { isCut } from '../../../hooks/useCut.ts'
import { Tooltip } from '../../../overlays/Tooltip/Tooltip.tsx'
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

const textOf = (children: ReactNode): string => {
  const parts = Children.toArray(children)
  return parts.every(part => typeof part === 'string' || typeof part === 'number') ? parts.join('') : ''
}

export const Tag = forwardRef(function Tag({ tone = 'neutral', icon, iconNode, as: Root = 'span', children, className = '', ...rest }: TagProps, ref: ForwardedRef<HTMLElement>) {
  const labelRef = useRef<HTMLSpanElement>(null)
  const tip = () => labelRef.current && isCut(labelRef.current) ? textOf(children) : ''
  const plain = Root === 'span'
  const label = <span ref={labelRef} className="tag-label">{children}</span>
  const tag = (
    <Root type={Root === 'button' ? 'button' : undefined} ref={ref} className={`tag tone-${tone} ${iconNode || icon ? 'has-icon ' : ''}${className}`} {...rest}>
      {iconNode ?? (icon && <Icon name={icon} size={12} />)}
      {plain ? <Tooltip label={tip}>{label}</Tooltip> : label}
    </Root>
  )
  return plain ? tag : <Tooltip label={tip}>{tag}</Tooltip>
})
