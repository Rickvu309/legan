import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import './Input.css'

// Bare controls keep the native editing contract inside a composite that draws its own edge.
export const Input = forwardRef(function Input({
  size = 'md', htmlSize, pill = false, invalid = false, bare = false, className, 'aria-invalid': ariaInvalid, ...props
}, ref) {
  const classes = [bare ? 'input-bare' : 'input', !bare && size !== 'md' && size, pill && 'pill', className]
  return <input ref={ref} size={htmlSize} className={classes.filter(Boolean).join(' ')}
    aria-invalid={ariaInvalid ?? (invalid || undefined)} {...props} />
})

function fitContent(field) {
  field.style.height = 'auto'
  const border = field.offsetHeight - field.clientHeight
  field.style.height = field.scrollHeight + border + 'px'
}

export const Textarea = forwardRef(function Textarea({
  invalid = false, bordered = false, bare = false, autoSize = false, className, 'aria-invalid': ariaInvalid, ...props
}, ref) {
  const control = useRef(null)
  const uncontrolled = props.value === undefined
  useImperativeHandle(ref, () => control.current, [])
  useLayoutEffect(() => {
    if (!autoSize) return
    const field = control.current
    const height = field.style.height
    const fit = () => fitContent(field)
    let width = field.clientWidth
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return
      width = field.clientWidth
      fit()
    })
    observer.observe(field)
    if (uncontrolled) field.addEventListener('input', fit)
    document.fonts.addEventListener('loadingdone', fit)
    return () => {
      field.style.height = height
      observer.disconnect()
      field.removeEventListener('input', fit)
      document.fonts.removeEventListener('loadingdone', fit)
    }
  }, [autoSize, uncontrolled])
  useLayoutEffect(() => {
    if (autoSize) fitContent(control.current)
  }, [autoSize, props.value, props.rows, props.placeholder])
  const classes = [bare ? 'textarea-bare' : 'textarea', bordered && 'bordered', className]
  return <textarea ref={control} className={classes.filter(Boolean).join(' ')}
    aria-invalid={ariaInvalid ?? (invalid || undefined)} {...props} />
})
