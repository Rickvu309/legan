import { Badge, Icon, Inline } from '../../src/design-system'

export default function ReviewCount() {
  return (
    <Inline gap={2}>
      <Icon name="railReviews" /> To review <Badge>3</Badge>
    </Inline>
  )
}
