import { Children, cloneElement, useId, type AriaAttributes, type HTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { Stack, Inline } from '../../primitives/Stack/Stack.tsx'
import { Text } from '../../primitives/Text/Text.tsx'
import './Field.css'

export interface FieldControlProps {
  id?: string
  required?: boolean
  'aria-describedby'?: string
  'aria-invalid'?: AriaAttributes['aria-invalid']
}

export interface FieldProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  label?: ReactNode
  description?: ReactNode
  error?: ReactNode
  required?: boolean
  htmlFor?: string
  className?: string
  children: ReactElement<FieldControlProps>
}

export function Field(all: FieldProps) {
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
        <label htmlFor={id} className="fld-label">
          <Inline as="span" gap={1}>
            <Text size="xs" weight="medium" tone="heading">{label}</Text>
            {needed && <span className="fld-req" aria-hidden="true">*</span>}
          </Inline>
        </label>
      )}
      {cloneElement(child, {
        id, required: needed,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : child.props['aria-invalid'],
      })}
      {(message || validates) && (
        <div className="fld-msg">
          {message && <Text id={messageId} as="p" size="xs" tone={error ? 'error' : 'muted'} role={error ? 'alert' : undefined}>{message}</Text>}
        </div>
      )}
    </Stack>
  )
}
