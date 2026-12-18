import { Children, cloneElement, useId } from 'react'
import { Stack, Inline } from '../../primitives/Stack/Stack.jsx'
import { Text } from '../../primitives/Text/Text.jsx'
import './Field.css'

export function Field(all) {
  const { label, description, error, required, htmlFor, className = '', children, ...props } = all
  const validates = Object.hasOwn(all, 'error')
  const autoId = useId()
  const child = Children.only(children)
  const id = child.props.id || htmlFor || autoId
  const needed = required ?? child.props.required
  const message = error || description
  const messageId = message ? id + (error ? '-error' : '-hint') : undefined
  const describedBy = [child.props['aria-describedby'], messageId].filter(Boolean).join(' ') || undefined

  return (
    <Stack gap={1.5} fullWidth className={'fld ' + className} {...props}>
      {label && (
        <Inline as="label" htmlFor={id} gap={1} className="fld-label">
          <Text size="xs" weight="medium" tone="heading">{label}</Text>
          {needed && <span className="fld-req" aria-hidden="true">*</span>}
        </Inline>
      )}
      {cloneElement(child, {
        id, required: needed,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : child.props['aria-invalid'],
      })}
      {(message || validates) && (
        <Text id={messageId} as="p" size="xs" tone={error ? 'error' : 'muted'} role={error ? 'alert' : undefined} className="fld-msg">
          {message || null}
        </Text>
      )}
    </Stack>
  )
}
