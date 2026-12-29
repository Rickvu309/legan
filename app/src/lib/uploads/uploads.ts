import { useEffect, useMemo, useRef, useState } from 'react'
import type { IssueFile } from '../../../../shared/index.ts'
import { MAX_FILE } from '../files/files.ts'
import { followText } from '../files/followText.ts'
import { api, newRequestId } from '../remote/index.ts'

type UploadState = 'uploading' | 'ready' | 'failed'

type Upload = { key: string; name: string; state: UploadState; progress: number; error?: string; reading?: boolean } & Partial<IssueFile>

type Uploads = {
  files: Upload[]
  add: (picked: Iterable<File>) => void
  remove: (key: string) => void
  clear: () => void
  uploading: boolean
  ready: IssueFile[]
}

type UploadedRef = { id: string; name?: string; size?: number; text?: { status?: string; lineCount?: number | null; truncated?: boolean; damaged?: true } }

type Refusal = { name?: string; code?: string; message?: string; wordless?: boolean } | null | undefined

const TOO_LARGE = `It’s larger than ${MAX_FILE.size}. Choose a smaller file.`
const FAILED = 'The upload failed. Attach the file again.'

const REFUSED: Record<string, string> = {
  file_too_large: TOO_LARGE,
  file_empty: 'The file is empty. Choose another one.',
  file_type_unsupported: 'Legan can’t take this kind of file. Try a PDF.',
  too_many_files: FAILED,
  file_missing: FAILED,
  multipart_invalid: FAILED,
  multipart_required: FAILED,
  idempotency_key_invalid: FAILED,
}

const failedOf = (list: Upload[], name: string): [number, number] => {
  const at = list.findIndex(f => f.state === 'failed' && f.name === name)
  return [Math.max(at, 0), at < 0 ? 0 : 1]
}

type Kept = { files: Upload[]; remove?: (key: string) => void; change: (fn: (list: Upload[]) => Upload[], file?: string) => void }

export function useUploads({ onReady, kept }: { onReady?: (file: IssueFile) => void; kept?: Kept } = {}): Uploads {
  const own = useState<Upload[]>([])
  const files = kept?.files ?? own[0]
  const setFiles: Kept['change'] = kept?.change ?? own[1]
  const followed = useRef(new Set<string>())
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  const isReading = (file: Upload): boolean => file.state === 'ready' && file.text === 'waiting' && !answered.has(file.key)
  useEffect(() => {
    for (const { key, fileId } of files.filter(isReading)) {
      if (!fileId || followed.current.has(key)) continue
      followed.current.add(key)
      void followText(fileId).then(read => {
        if (read) change(key, read)
        setAnswered(keys => new Set([...keys, key]))
      })
    }
  })
  const stops = useRef(new Map<string, AbortController>())
  const change = (key: string, values: Partial<Upload>): void => setFiles(list => list.map(f => (f.key === key ? { ...f, ...values } : f)), key)
  const drop = (key: string): void => setFiles(list => list.filter(f => f.key !== key), key)
  const add = (picked: Iterable<File>): void => {
    for (const file of picked) {
      const key = newRequestId('upload')
      const isTooLarge = file.size > MAX_FILE.bytes
      setFiles(list => [...list.toSpliced(...failedOf(list, file.name)), { key, name: file.name, progress: 0, ...(isTooLarge ? { state: 'failed', error: TOO_LARGE } : { state: 'uploading' }) }])
      if (isTooLarge) continue
      const controller = new AbortController()
      stops.current.set(key, controller)
      api().files.upload(file, { idempotencyKey: key, signal: controller.signal, onProgress: ({ loaded, total }) => change(key, { progress: (loaded / total) * 100 }) }).then(
        uploaded => {
          const ref = uploaded as UploadedRef
          const ready: IssueFile = { fileId: ref.id, name: ref.name || file.name, size: ref.size ?? file.size, text: ref.text?.status ?? 'ok', lineCount: ref.text?.lineCount ?? null, truncated: !!ref.text?.truncated, ...(ref.text?.damaged && { damaged: true }) }
          if (!onReady) return change(key, { state: 'ready', ...ready })
          drop(key)
          onReady(ready)
          if (ready.text === 'waiting') void followText(ready.fileId)
        },
        (failure: unknown) => {
          const error = failure as Refusal
          return error?.name !== 'AbortError' && change(key, { state: 'failed', error: REFUSED[error?.code as string] ?? ((!error?.wordless && error?.message) || FAILED) })
        },
      ).finally(() => stops.current.delete(key))
    }
  }
  const remove = (key: string): void => {
    stops.current.get(key)?.abort()
    if (kept?.remove) kept.remove(key)
    else drop(key)
  }
  return {
    files: files.some(isReading) ? files.map(file => (isReading(file) ? { ...file, reading: true } : file)) : files,
    add,
    remove,
    clear: () => setFiles(() => []),
    uploading: files.some(f => f.state === 'uploading'),
    ready: useMemo(() => files.filter(f => f.state === 'ready').map(f => ({ fileId: f.fileId!, name: f.name, size: f.size!, text: f.text!, lineCount: f.lineCount!, truncated: f.truncated!, ...(f.damaged && { damaged: true }) })), [files]),
  }
}
