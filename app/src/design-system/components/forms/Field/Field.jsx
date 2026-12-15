import { cloneElement, isValidElement, useId } from 'react'
import { Text } from '../../primitives/Text/Text.jsx'
import './Field.css'

// Accessible form field molecule: wires label, optional description, and validation error via useId.
export function Field({ label, description, error, required = false, htmlFor, className = '', children }) {
  const autoId = useId()
  const id = htmlFor || autoId
  const descId = description ? `${id}-desc` : undefined
  const errId = error ? `${id}-err` : undefined
  const describedBy = [descId, errId].filter(Boolean).join(' ') || undefined

  const control = isValidElement(children)
    ? cloneElement(children, {
        id: children.props.id ?? id,
        'aria-describedby': describedBy ?? children.props['aria-describedby'],
        'aria-invalid': error ? true : children.props['aria-invalid'],
        ...(error && 'invalid' in children.props ? { invalid: true } : null),
      })
    : children

  return (
    <div className={'fld ' + className}>
      {label && (
        <label htmlFor={id} className="fld-label">
          <Text size="xs" weight="medium" tone="heading">{label}</Text>
          {required && <span className="fld-req" aria-hidden="true">*</span>}
        </label>
      )}
      {control}
      {description && !error && <Text id={descId} as="p" size="xs" tone="muted" className="fld-help">{description}</Text>}
      {error && <Text id={errId} as="p" size="xs" tone="error" role="alert" className="fld-help">{error}</Text>}
    </div>
  )
}
