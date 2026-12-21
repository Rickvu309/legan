import { isSurfaceClick } from '../../foundations/interaction.ts'
import { forwardRef, type CSSProperties, type ForwardedRef, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react'
import { useDesignSystem } from '../../provider/DesignSystemProvider.tsx'
import { Checkbox } from '../../components/forms/Checkbox/Checkbox.tsx'
import './Row.css'

type RowStyle = CSSProperties & { '--row-depth': number }

export interface RowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'onSelect'> {
  title: ReactNode
  href?: string
  to?: string
  leading?: ReactNode
  trailing?: ReactNode
  onOpen?: (event: MouseEvent<HTMLElement>) => void
  onSelect?: (selected: boolean, event: MouseEvent<HTMLButtonElement>) => void
  selectLabel?: string
  selected?: boolean
  selecting?: boolean
  focused?: boolean
  faded?: boolean
  depth?: number
  last?: boolean
}

export const Row = forwardRef(function Row({
  title, href: hrefProp, to, leading, trailing, onOpen, onSelect, selectLabel, selected, selecting, focused, faded,
  depth = 0, last, style, className, ...props
}: RowProps, ref: ForwardedRef<HTMLDivElement>) {
  const { routeHref } = useDesignSystem()
  const href = hrefProp ?? (to != null ? routeHref(to) : undefined)
  const classes = ['row', selected && 'selected', selecting && 'selecting', focused && 'focused', faded && 'faded',
    depth > 0 && 'row-child', last && 'last', className]
  const rowStyle: RowStyle = { '--row-depth': depth, ...style }
  const open = (event: MouseEvent<HTMLDivElement>) => {
    if (isSurfaceClick(event)) onOpen?.(event)
  }
  return (
    <div {...props} ref={ref} className={classes.filter(Boolean).join(' ')} onClick={open} inert={faded || undefined}
      style={rowStyle} data-selected={selected || undefined}>
      {onSelect && !faded && (
        <Checkbox className="row-check" label={selectLabel || 'Select ' + title} checked={selected} onChange={onSelect} />
      )}
      {leading}
      {href ? <a className="title" href={href}>{title}</a> : onOpen
        ? <button type="button" className="title" onClick={onOpen}>{title}</button>
        : <span className="title">{title}</span>}
      {trailing}
    </div>
  )
})
