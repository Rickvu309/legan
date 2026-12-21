import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type AriaAttributes, type ComponentPropsWithoutRef, type ForwardedRef } from 'react'
import './Input.css'

export type InputSize = 'sm' | 'md' | 'lg'

export interface InputProps extends Omit<ComponentPropsWithoutRef<'input'>, 'size'> {
  size?: InputSize
  htmlSize?: number
  pill?: boolean
  invalid?: boolean
  bare?: boolean
  className?: string
  'aria-invalid'?: AriaAttributes['aria-invalid']
}

export interface TextareaProps extends ComponentPropsWithoutRef<'textarea'> {
  invalid?: boolean
  bordered?: boolean
  bare?: boolean
  autoSize?: boolean
  className?: string
  'aria-invalid'?: AriaAttributes['aria-invalid']
}

export const Input = forwardRef(function Input({
  size = 'md', htmlSize, pill = false, invalid = false, bare = false, className, 'aria-invalid': ariaInvalid, ...props
}: InputProps, ref: ForwardedRef<HTMLInputElement>) {
  const classes = [bare ? 'input-bare' : 'input', !bare && size !== 'md' && size, pill && 'pill', className]
  return <input ref={ref} size={htmlSize} className={classes.filter(Boolean).join(' ')}
    aria-invalid={ariaInvalid ?? (invalid || undefined)} {...props} />
})

function fitContent(field: HTMLTextAreaElement) {
  field.style.height = 'auto'
  const border = field.offsetHeight - field.clientHeight
  field.style.height = field.scrollHeight + border + 'px'
}

export const Textarea = forwardRef(function Textarea({
  invalid = false, bordered = false, bare = false, autoSize = false, className, 'aria-invalid': ariaInvalid, ...props
}: TextareaProps, ref: ForwardedRef<HTMLTextAreaElement>) {
  const control = useRef<HTMLTextAreaElement>(null)
  const uncontrolled = props.value === undefined
  useImperativeHandle(ref, () => control.current!, [])
  useLayoutEffect(() => {
    if (!autoSize) return
    const field = control.current!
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
    if (autoSize) fitContent(control.current!)
  }, [autoSize, props.value, props.rows, props.placeholder])
  const classes = [bare ? 'textarea-bare' : 'textarea', bordered && 'bordered', className]
  return <textarea ref={control} className={classes.filter(Boolean).join(' ')}
    aria-invalid={ariaInvalid ?? (invalid || undefined)} {...props} />
})
