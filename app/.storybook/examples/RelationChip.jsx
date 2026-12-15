import { useState } from 'react'
import { Button, RelationChip } from '../../src/design-system'

export default function Dependency() {
  const [linked, setLinked] = useState(true)
  return linked
    ? <RelationChip type="blocked-by" issueId="MKT-17"
        title="Approve the brief" onRemove={() => setLinked(false)} />
    : <Button icon="link" onClick={() => setLinked(true)}>Restore dependency</Button>
}
