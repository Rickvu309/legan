import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type AriaAttributes, type ComponentPropsWithoutRef, type ForwardedRef, type KeyboardEventHandler } from 'react'
import { composing } from '../../../hooks/composing.ts'
import './Input.css'
import { afterRemeasure } from '../../../hooks/useBoxWidth.ts'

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

function unlessComposing<T extends Element>(run: KeyboardEventHandler<T> | undefined): KeyboardEventHandler<T> | undefined {
  return run && (event => { if (!composing(event)) run(event) })
}

export const Input = forwardRef(function Input({
  size = 'md', htmlSize, pill = false, invalid = false, bare = false, className, 'aria-invalid': ariaInvalid, onKeyDown, ...props
}: InputProps, ref: ForwardedRef<HTMLInputElement>) {
  const classes = [bare ? 'input-bare' : 'input', !bare && size !== 'md' && size, pill && 'pill', className]
  return <input ref={ref} size={htmlSize} className={classes.filter(Boolean).join(' ')}
    aria-invalid={ariaInvalid ?? (invalid || undefined)} onKeyDown={unlessComposing(onKeyDown)} {...props} />
})

const widths = new Map<HTMLTextAreaElement, number>()
const fittedAhead = new Set<HTMLTextAreaElement>()
let observer: ResizeObserver | null = null
let forget = () => {}

function placesAround(fields: HTMLTextAreaElement[]) {
  const places = new Map<Element, number>()
  for (const field of fields) {
    if (!field.style.height) continue
    for (let at = field.parentElement; at && !places.has(at); at = at.parentElement) places.set(at, at.scrollTop)
  }
  return [...places].filter(([, top]) => top > 0)
}

function fit(fields: HTMLTextAreaElement[]) {
  const places = placesAround(fields)
  const overflows = fields.map(field => field.style.overflow)
  for (const field of fields) {
    field.style.height = 'auto'
    field.style.overflow = 'hidden'
  }
  const heights = fields.map(field => field.scrollHeight + field.offsetHeight - field.clientHeight)
  fields.forEach((field, i) => {
    field.style.height = heights[i] + 'px'
    field.style.overflow = overflows[i]!
  })
  for (const [at, top] of places) at.scrollTop = top
}

function fitWithNewFields(field: HTMLTextAreaElement) {
  if (fittedAhead.delete(field)) return
  if (field.style.height) return fit([field])
  const others = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-autosize]')].filter(other => other !== field && !other.style.height)
  fit([field, ...others])
  if (!others.length) return
  for (const other of others) fittedAhead.add(other)
  queueMicrotask(() => fittedAhead.clear())
}

function fitNarrowedOrWidened(found: HTMLTextAreaElement[]) {
  const fields = found.filter(field => widths.has(field) && field.clientWidth !== widths.get(field))
  for (const field of fields) widths.set(field, field.clientWidth)
  if (fields.length) fit(fields)
}

const fitResized = (entries: ResizeObserverEntry[]) => fitNarrowedOrWidened(entries.map(entry => entry.target as HTMLTextAreaElement))

const fitEvery = () => fit([...widths.keys()])

function keepFitted(field: HTMLTextAreaElement) {
  if (!widths.size) {
    document.fonts.addEventListener('loadingdone', fitEvery)
    forget = afterRemeasure(() => fitNarrowedOrWidened([...widths.keys()]))
  }
  widths.set(field, field.clientWidth)
  observer ??= new ResizeObserver(fitResized)
  observer.observe(field)
  return () => {
    widths.delete(field)
    observer!.unobserve(field)
    if (widths.size) return
    document.fonts.removeEventListener('loadingdone', fitEvery)
    forget()
  }
}

export const Textarea = forwardRef(function Textarea({
  invalid = false, bordered = false, bare = false, autoSize = false, className, 'aria-invalid': ariaInvalid, onKeyDown, ...props
}: TextareaProps, ref: ForwardedRef<HTMLTextAreaElement>) {
  const control = useRef<HTMLTextAreaElement>(null)
  const uncontrolled = props.value === undefined
  useImperativeHandle(ref, () => control.current!, [])
  useLayoutEffect(() => {
    if (!autoSize) return
    const field = control.current!
    const height = fittedAhead.has(field) ? '' : field.style.height
    const release = keepFitted(field)
    const refit = () => fit([field])
    if (uncontrolled) field.addEventListener('input', refit)
    return () => {
      release()
      field.removeEventListener('input', refit)
      field.style.height = height
    }
  }, [autoSize, uncontrolled])
  useLayoutEffect(() => {
    if (autoSize) fitWithNewFields(control.current!)
  }, [autoSize, props.value, props.rows, props.placeholder])
  const classes = [bare ? 'textarea-bare' : 'textarea', bordered && 'bordered', className]
  return <textarea ref={control} data-autosize={autoSize ? '' : undefined} className={classes.filter(Boolean).join(' ')}
    aria-invalid={ariaInvalid ?? (invalid || undefined)} onKeyDown={unlessComposing(onKeyDown)} {...props} />
})
