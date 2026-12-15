import { MentionChip, Text } from '../../src/design-system'

export default function ReviewRequest() {
  return (
    <Text as="p">
      <MentionChip label="Lan" /> can you check the dates in{' '}
      <MentionChip kind="document" label="Launch brief" /> before Friday?
    </Text>
  )
}
