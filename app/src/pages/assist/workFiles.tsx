import type { ReactNode } from 'react'
import { ProgressRing, ResourceLink } from '../../design-system/index.ts'
import type { useUploads } from '../../lib/uploads/uploads.ts'
import { keepFocus } from './keepFocus.ts'

const TEXT: Record<string, string | null> = {
  ok: null,
  none: 'No text to read',
  unsupported: 'Legan can’t read this kind of file',
  failed: 'Legan couldn’t read the text',
  waiting: 'Legan can’t read this file right now and will try again',
  unread: 'Legan couldn’t read this file. Upload it again later',
}

const uploading = (progress: number) => <>Uploading <span className="as-progress">{Math.round(progress)}%</span></>

export function WorkFiles({ files, onRemove, children }: { files: ReturnType<typeof useUploads>['files']; onRemove: (key: string) => void; children?: ReactNode }) {
  if (!files.length && !children) return null
  return (
    <div className="as-sources scroll-fade" role="group" aria-label={!children ? 'Attached files' : files.length ? 'Chat sources and files' : 'Chat sources'}>
      <div className="as-sources-list">
        {children}
        {files.map(f => (
          <ResourceLink key={f.key} title={f.name} onRemove={e => { keepFocus(e.currentTarget); onRemove(f.key) }}
            icon={f.state === 'uploading' ? <ProgressRing size="sm" value={f.progress} label="" /> : 'file'}
            tone={f.state === 'failed' ? 'error' : 'neutral'}
            subtitle={f.state === 'uploading' ? uploading(f.progress) : f.state === 'failed' ? f.error : f.reading ? 'Reading the text…' : TEXT[f.text ?? '']} />
        ))}
      </div>
    </div>
  )
}
