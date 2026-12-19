import { useRef, useState } from 'react'
import { api, newRequestId } from '../remote/index.js'

const REFUSED = {
  file_too_large: 'It’s larger than 50 MB.',
  file_empty: 'The file is empty.',
  file_type_unsupported: 'Legan can’t take this kind of file.',
  too_many_files: 'Too many files at once.',
}

export function useUploads({ onReady } = {}) {
  const [files, setFiles] = useState([])
  const stops = useRef(new Map())
  const change = (key, values) => setFiles(list => list.map(f => (f.key === key ? { ...f, ...values } : f)))
  const drop = key => setFiles(list => list.filter(f => f.key !== key))
  const add = picked => {
    for (const file of picked) {
      const key = newRequestId('upload')
      const controller = new AbortController()
      stops.current.set(key, controller)
      setFiles(list => [...list, { key, name: file.name, state: 'uploading', progress: 0 }])
      api().files.upload(file, { idempotencyKey: key, signal: controller.signal, onProgress: ({ loaded, total }) => change(key, { progress: (loaded / total) * 100 }) }).then(
        ref => {
          const ready = { fileId: ref.id, name: ref.name || file.name, size: ref.size ?? file.size, text: ref.text?.status ?? 'ok', lineCount: ref.text?.lineCount ?? null, truncated: !!ref.text?.truncated }
          if (!onReady) return change(key, { state: 'ready', ...ready })
          drop(key)
          onReady(ready)
        },
        error => error?.name !== 'AbortError' && change(key, { state: 'failed', error: REFUSED[error?.code] ?? error?.message ?? 'The upload failed.' }),
      ).finally(() => stops.current.delete(key))
    }
  }
  const remove = key => {
    stops.current.get(key)?.abort()
    drop(key)
  }
  return {
    files,
    add,
    remove,
    clear: () => setFiles([]),
    uploading: files.some(f => f.state === 'uploading'),
    ready: files.filter(f => f.state === 'ready').map(f => ({ fileId: f.fileId, name: f.name, size: f.size, text: f.text, lineCount: f.lineCount, truncated: f.truncated })),
  }
}
