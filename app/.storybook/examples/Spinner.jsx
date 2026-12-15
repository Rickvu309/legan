import { useEffect, useState } from 'react'
import { Button, Inline, Spinner } from '../../src/design-system'

export default function BriefPreview() {
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setPending(false), 1200)
    return () => clearTimeout(timer)
  }, [pending])

  return (
    <Inline gap={3}>
      <Button disabled={pending} onClick={() => setPending(true)}>
        {pending ? 'Refreshing…' : 'Refresh preview'}
      </Button>
      <Spinner active={pending} delayed label="Refreshing preview" />
    </Inline>
  )
}
