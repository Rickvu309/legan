import { isSurfaceClick } from '../../foundations/interaction.ts'
import { forwardRef, type CSSProperties, type ForwardedRef, type HTMLAttributes, type MouseEvent, type ReactNode, type Ref } from 'react'
import { useDesignSystem } from '../../provider/DesignSystemProvider.tsx'
import { useCutTip } from '../../hooks/useCut.ts'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import { Checkbox } from '../../components/forms/Checkbox/Checkbox.tsx'
import './Row.css'

type RowStyle = CSSProperties & { '--row-depth': number }

export interface RowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'onSelect'> {
  title: ReactNode
  titleTooltip?: () => ReactNode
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
  title, titleTooltip, href: hrefProp, to, leading, trailing, onOpen, onSelect, selectLabel, selected, selecting, focused, faded,
  depth = 0, last, style, className, ...props
}: RowProps, ref: ForwardedRef<HTMLDivElement>) {
  const { routeHref } = useDesignSystem()
  const [titleRef, tip] = useCutTip<HTMLElement>(title)
  const href = hrefProp ?? (to != null ? routeHref(to) : undefined)
  const classes = ['row', href && 'row-link', selected && 'selected', selecting && 'selecting', focused && 'focused', faded && 'faded',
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
      <Tooltip label={titleTooltip ?? tip} align="start">
        {href ? <a ref={titleRef as Ref<HTMLAnchorElement>} className="title" href={href}>{title}</a> : onOpen
          ? <button ref={titleRef as Ref<HTMLButtonElement>} type="button" className="title" onClick={onOpen}>{title}</button>
          : <span ref={titleRef} className="title">{title}</span>}
      </Tooltip>
      {trailing}
    </div>
  )
})
