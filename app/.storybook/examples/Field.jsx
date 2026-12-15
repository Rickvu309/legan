import { useState } from 'react'
import { Field, Input } from '../../src/design-system'

export default function TeamIdentifier() {
  const [id, setId] = useState('MKT')
  const valid = /^[A-Z]{2,5}$/.test(id)
  return (
    <Field label="Team identifier" required
      description={`Your next issue will be ${id}-1.`}
      error={!valid && 'Use two to five letters, without numbers or spaces.'}>
      <Input value={id} onChange={event => setId(event.target.value.toUpperCase())} />
    </Field>
  )
}
