import { useState } from 'react'
import { Inline, Toggle } from '../../src/design-system'

export default function ReviewNotifications() {
  const [enabled, setEnabled] = useState(true)
  return (
    <Inline as="label" gap={5}>
      Notify me about reviews
      <Toggle label="Notify me about reviews" checked={enabled} onChange={setEnabled} />
    </Inline>
  )
}
