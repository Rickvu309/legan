import { useState } from 'react'
import { Field, PrefixInput } from '../../src/design-system'

export default function WorkspaceAddress() {
  const [slug, setSlug] = useState('marketing')
  return (
    <Field label="Workspace URL" description="Use lowercase letters, digits and hyphens."
      error={!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && 'Enter a valid workspace name.'}>
      <PrefixInput prefix="office.legan.app/" value={slug} onChange={setSlug} clearable />
    </Field>
  )
}
