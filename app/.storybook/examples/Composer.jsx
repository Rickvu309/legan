import { useState } from 'react'
import { Composer, Stack, Text } from '../../src/design-system'

export default function Discussion() {
  const [draft, setDraft] = useState('')
  const [comments, setComments] = useState(['Can we launch on Friday?'])
  function reply(text) {
    setComments([...comments, text.trim()])
    setDraft('')
  }
  return (
    <Stack fullWidth gap={3}>
      <Stack role="log" aria-label="Comments">
        {comments.map((text, i) => <Text as="p" key={i}>{text}</Text>)}
      </Stack>
      <Composer variant="comment" placeholder="Reply to Lan…"
        value={draft} onChange={setDraft} onSubmit={reply} />
    </Stack>
  )
}
