import { Icon, Inline, Text } from '../../src/design-system'

export default function ProjectMetadata() {
  return (
    <Inline gap={4} wrap>
      <Inline><Icon name="project" />Q1 launch</Inline>
      <Inline><Icon name="calendar" /><Text tone="muted">Due Jan 15</Text></Inline>
      <Inline><Icon name="attach" /><Text tone="muted">2 files</Text></Inline>
    </Inline>
  )
}
