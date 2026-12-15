import { useState } from 'react'
import { Banner, Text } from '../../src/design-system'

export default function RestoreProject() {
  const [archived, setArchived] = useState(true)
  return archived
    ? <Banner icon="projects" actionLabel="Restore" onAction={() => setArchived(false)}>
        Q1 launch is archived. Only project members can see it.
      </Banner>
    : <Text role="status">Q1 launch is back in the project list.</Text>
}
