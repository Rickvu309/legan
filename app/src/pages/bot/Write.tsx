import { useRef } from 'react'
import { Button, Composer, IconButton, Inline, ProgressRing, ResourceLink } from '../../design-system/index.ts'
import { useDraft } from '../../lib/drafts.ts'
import type { useKeptUploads } from '../../lib/uploads/keptUploads.ts'
import type { Outbox } from './outbox.ts'

type Uploads = ReturnType<typeof useKeptUploads>

export const UploadList = ({ uploads: { files, remove } }: { uploads: Pick<Uploads, 'files' | 'remove'> }) => (
  <Inline wrap className="bot-files">{files.map(file => (
    <ResourceLink key={file.key} title={file.name} onRemove={() => remove(file.key)} tone={file.state === 'failed' ? 'error' : 'neutral'}
      icon={file.state === 'uploading' ? <ProgressRing size="sm" value={file.progress} label="" /> : 'file'}
      subtitle={file.state === 'uploading' ? 'Uploading…' : file.state === 'failed' ? file.error : null} />
  ))}</Inline>
)

type Props = { send: Outbox['send']; uploads: Uploads; seen: string | null; stop: (() => void) | null }

export function Write({ send, uploads, seen, stop }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useDraft('bot')
  const { files, ready, uploading } = uploads
  return (
    <>
      <input ref={input} type="file" hidden multiple aria-label="Attach files" onChange={event => {
        const picked = [...(event.currentTarget.files ?? [])]
        event.currentTarget.value = ''
        if (picked.length) uploads.add(picked)
      }} />
      <Composer rows={1} label="Message Legan" placeholder="Message Legan…" value={draft} onChange={setDraft} allowEmpty={ready.length > 0} enterSends submitting={uploading}
        {...(uploading && { submitReason: 'Wait until your files have uploaded.' })}
        onSubmit={text => {
          send(text.trim(), ready, seen)
          setDraft('')
          uploads.clear()
        }}
        attachments={files.length > 0 && <UploadList uploads={uploads} />}
        footerLeft={<IconButton icon="attach" label="Attach files" onClick={() => input.current?.click()} />}
        footerRight={stop && <Button size="sm" icon="stop" onClick={stop}>Stop answer</Button>} />
    </>
  )
}
