import { useState } from 'react'
import { Button, Panel, Row } from '../../src/design-system'

export default function TeamPanel() {
  const [all, setAll] = useState(false)
  const action = (
    <Button size="sm" aria-pressed={all} onClick={() => setAll(!all)}>
      Include archived
    </Button>
  )
  return (
    <Panel as="section" aria-label="Marketing projects" title="Projects" actions={action}>
      <Row title="Q1 launch" />
      <Row title="Pricing page" />
      {all && <Row title="Year in review" trailing="Archived" />}
    </Panel>
  )
}
