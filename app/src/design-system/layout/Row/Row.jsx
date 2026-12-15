import { isSurfaceClick } from '../../foundations/interaction.js'
import { forwardRef } from 'react'
import { Checkbox } from '../../components/forms/Checkbox/Checkbox.jsx'
import './Row.css'

// Selection, opening the item and using its other controls are independent actions.
export const Row = forwardRef(function Row({
  title, href, leading, trailing, onOpen, onSelect, selectLabel, selected, selecting, focused,
  depth = 0, last, style, className, ...props
}, ref) {
  const classes = ['row', selected && 'selected', selecting && 'selecting', focused && 'focused',
    depth > 0 && 'row-child', last && 'last', className]
  const open = event => {
    if (isSurfaceClick(event)) onOpen?.(event)
  }
  return (
    <div {...props} ref={ref} className={classes.filter(Boolean).join(' ')} onClick={open}
      style={{ '--row-depth': depth, ...style }} data-selected={selected || undefined}>
      {onSelect && (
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
