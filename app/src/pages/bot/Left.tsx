import { Button, Icon, Inline, SettingsCard, Stack, Text, copyWithToast, toast } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import type { useKeptUploads } from '../../lib/uploads/keptUploads.ts'
import { leftIn, type Outbox } from './outbox.ts'
import { UploadList } from './Write.tsx'

export function deleteMessage(outbox: Outbox, id?: string): void {
  const undo = outbox.remove(id)
  if (undo) toast('Message deleted', { action: 'Undo', onAction: undo })
}

function LeftText({ text, files, remove }: { text: string; files: readonly string[]; remove: () => void }) {
  return (
    <SettingsCard flush className="bot-card">
      <Stack className="bot-content" gap={3}>
        {text && <p className="bot-left-text">{text}</p>}
        {files.map((name, i) => <span className="as-attached" key={i}><Icon name="attach" />{name}</span>)}
        <Inline wrap gap={2}>
          {text && <Button size="sm" aria-label="Copy this text" onClick={() => copyWithToast(text, 'Text copied')}>Copy</Button>}
          <Button size="sm" aria-label="Delete this text" onClick={remove}>Delete</Button>
        </Inline>
      </Stack>
    </SettingsCard>
  )
}

export function Left({ outbox, uploads, here }: { outbox: Outbox; uploads: ReturnType<typeof useKeptUploads>; here: ReadonlySet<unknown> }) {
  const drafts = useStore(s => s.composerDrafts)
  const typed = drafts?.['bot'] ?? ''
  const unsent = leftIn(drafts).filter(message => !here.has(message.id))
  if (!typed.trim() && !unsent.length && !uploads.files.length) return null
  return (
    <Stack as="section" gap={3} className="bot-left" aria-label="Not sent">
      <Text as="h2" weight="medium">Not sent</Text>
      {unsent.map(({ id, text, files }) => <LeftText key={id} text={text} files={files.map(file => file.name)} remove={() => deleteMessage(outbox, id)} />)}
      {typed.trim() && <LeftText text={typed} files={[]} remove={() => deleteMessage(outbox)} />}
      {uploads.files.length > 0 && <UploadList uploads={uploads} />}
    </Stack>
  )
}
