import { useMemo, useSyncExternalStore } from 'react'
import type { TestFile } from '../../../../../shared/index.ts'
import { available } from '../../../lib/available.ts'
import { fileHref } from '../../../lib/files/FileView.tsx'
import { uid } from '../../../lib/store.ts'
import { useUploads } from '../../../lib/uploads/uploads.ts'

type Kept = NonNullable<NonNullable<Parameters<typeof useUploads>[0]>['kept']>
type Upload = Kept['files'][number]

export const MAX_FILES = 10

const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i
const VIDEOS: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }

export const videoType = (name: string): string | null => VIDEOS[name.split('.').at(-1)?.toLowerCase() ?? ''] ?? null

export const isPicture = (name: string): boolean => PICTURE.test(name)

const isHere = (id: string): boolean => id.startsWith('blob:') || id.startsWith('data:image/')

export const fileSrc = (file: TestFile): string | null => isHere(file.fileId) ? file.fileId : fileHref(file.fileId)

const NONE: Upload[] = []
const waiting = new Map<string, Upload[]>()
const listeners = new Set<() => void>()

const change = (key: string, fn: (list: Upload[]) => Upload[]) => {
  const next = fn(waiting.get(key) ?? NONE)
  if (next.length) waiting.set(key, next)
  else waiting.delete(key)
  for (const listener of listeners) listener()
}

export const forgetEvidence = (key: string): void => change(key, () => [])

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const localFile = (file: File): Upload => ({ key: uid('upload'), name: file.name, state: 'ready', progress: 100, fileId: URL.createObjectURL(file), size: file.size, text: 'ok', lineCount: null, truncated: false })

export function useEvidence(key: string) {
  const files = useSyncExternalStore(subscribe, () => waiting.get(key) ?? NONE)
  const kept = useMemo<Kept>(() => ({ files, change: fn => change(key, fn) }), [files, key])
  const uploads = useUploads({ kept })
  const room = MAX_FILES - files.filter(one => one.state !== 'failed').length
  return {
    files,
    uploading: uploads.uploading,
    failed: files.some(one => one.state === 'failed'),
    ready: uploads.ready.map(({ fileId, name, size }): TestFile => ({ fileId, name, size })),
    add(picked: Iterable<File>): boolean {
      const all = [...picked]
      const taken = all.slice(0, Math.max(0, room))
      if (available('localFiles')) change(key, list => [...list, ...taken.map(localFile)])
      else uploads.add(taken)
      return taken.length === all.length
    },
    remove: uploads.remove,
  }
}

export type EvidenceControl = ReturnType<typeof useEvidence>
