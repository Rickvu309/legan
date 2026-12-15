import { Chip, Inline } from '../../src/design-system'

export default function IssueLabels() {
  return (
    <Inline wrap>
      <Chip icon="project">Q1 launch</Chip>
      <Chip dot="var(--email)">Email</Chip>
      <Chip dot="var(--pending)">Audience</Chip>
    </Inline>
  )
}
