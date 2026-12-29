import { useId, useRef } from 'react'
import { Button, Dialog, Stack, Text, Textarea, openDialog } from '../../../design-system/index.ts'
import type { UncopiedText } from './unsavedNotice.ts'

export const offerText = (uncopied: UncopiedText): void => openDialog(close => (
  <UncopiedTextDialog {...uncopied} onClose={() => {
    close()
    uncopied.onClose()
  }} />
))

function UncopiedTextDialog({ title, text, partial, discard, onClose }: UncopiedText) {
  const field = useRef<HTMLTextAreaElement>(null)
  const hint = useId()
  return (
    <Dialog title="Couldn’t copy. Select the text instead." onClose={onClose} initialFocus={field} footer={<>
      <Button onClick={() => {
        discard()
        onClose()
      }}>Discard changes</Button>
      <Button kind="primary" onClick={onClose}>Close</Button>
    </>}>
      <Stack className="dialog-body" gap={3}>
        <Text as="p" id={hint} tone="muted">{`This is your earlier edit of “${title}”.${partial ? ' Only the text is here, not pictures or layout.' : ''}`}</Text>
        <Textarea ref={field} bordered readOnly rows={10} aria-label="Earlier edit" aria-describedby={hint} value={text} onFocus={event => event.currentTarget.select()} />
      </Stack>
    </Dialog>
  )
}
