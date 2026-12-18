import { ProgressRing, ResourceLink } from '../../design-system'

const TEXT = {
  ok: null,
  none: 'No text to read',
  unsupported: 'Legan can’t read this kind of file',
  failed: 'Legan couldn’t read the text',
}

export function WorkFiles({ files, onRemove }) {
  if (!files.length) return null
  return (
    <div className="as-sources" role="group" aria-label="Attached files">
      {files.map(f => (
        <ResourceLink key={f.key} title={f.name} onRemove={() => onRemove(f.key)}
          icon={f.state === 'uploading' ? <ProgressRing size="sm" value={f.progress} label="" /> : 'file'}
          tone={f.state === 'failed' ? 'error' : 'neutral'}
          subtitle={f.state === 'uploading' ? `Uploading ${Math.round(f.progress)}%` : f.state === 'failed' ? f.error : TEXT[f.text]} />
      ))}
    </div>
  )
}
