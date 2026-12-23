import type { ReactNode } from 'react'
import { available } from '../../lib/available.ts'
import type { DraftKey } from './drafts.ts'
import { useDraft } from '../../lib/drafts.ts'
import { useKeptUploads } from './keptUploads.ts'
import { useSources } from './Sources.tsx'
import { WorkFiles } from './workFiles.tsx'

type Extras = {
  tools: ReactNode
  attachments: ReactNode
  uploading: boolean
  sent: () => { sources: string[]; files: { fileId: string; name: string }[] }
  clear: () => void
}

const idsIn = (kept: string): string[] => kept.split(' ').filter(Boolean)

export function PromptExtras({ draft, project, children }: { draft: DraftKey; project: string; children: (extras: Extras) => ReactNode }) {
  const [kept, keep] = useDraft(`${draft}:sources`)
  const uploads = useKeptUploads(draft)
  const ids = idsIn(kept)
  const { tools, chips } = useSources(ids, next => keep(next.join(' ')), { onFiles: available('localRunner') ? undefined : uploads.add, project })
  return children({
    tools,
    attachments: <WorkFiles files={uploads.files} onRemove={uploads.remove}>{chips || undefined}</WorkFiles>,
    uploading: uploads.files.some(file => file.state === 'uploading'),
    sent: () => ({ sources: ids, files: uploads.ready.map(file => ({ fileId: file.fileId!, name: file.name })) }),
    clear: () => {
      keep('')
      uploads.clear()
    },
  })
}
