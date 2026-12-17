import { useRef, useState } from 'react'
import { ProgressRing, ResourceLink } from '../../design-system'
import { api, newRequestId } from '../../lib/remote/index.js'

const REFUSED = {
  file_too_large: 'It’s larger than 50 MB.',
  file_empty: 'The file is empty.',
  file_type_unsupported: 'Legan can’t take this kind of file.',
  too_many_files: 'Too many files at once.',
}
const TEXT = {
  ok: null,
  none: 'No text to read',
  unsupported: 'Legan can’t read this kind of file',
  failed: 'Legan couldn’t read the text',
}

export function useWorkFiles() {
  const [files, setFiles] = useState([])
  const stops = useRef(new Map())
  const change = (key, values) => setFiles(list => list.map(f => (f.key === key ? { ...f, ...values } : f)))
  const add = picked => {
    for (const file of picked) {
      const key = newRequestId('upload')
      const controller = new AbortController()
      stops.current.set(key, controller)
      setFiles(list => [...list, { key, name: file.name, state: 'uploading', progress: 0 }])
      api().files.upload(file, { idempotencyKey: key, signal: controller.signal, onProgress: ({ loaded, total }) => change(key, { progress: (loaded / total) * 100 }) }).then(
        ref => change(key, { state: 'ready', fileId: ref.id, text: ref.text?.status ?? 'ok' }),
        error => error?.name !== 'AbortError' && change(key, { state: 'failed', error: REFUSED[error?.code] ?? error?.message ?? 'The upload failed.' }),
      ).finally(() => stops.current.delete(key))
    }
  }
  const remove = key => {
    stops.current.get(key)?.abort()
    setFiles(list => list.filter(f => f.key !== key))
  }
  return {
    files,
    add,
    remove,
    clear: () => setFiles([]),
    uploading: files.some(f => f.state === 'uploading'),
    refs: files.filter(f => f.state === 'ready').map(f => ({ fileId: f.fileId })),
  }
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
