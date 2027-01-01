import { useEffect, useRef, useState } from 'react'
import { available } from '../../../lib/available.ts'
import { api, newRequestId } from '../../../lib/remote/index.ts'
import { PictureRefused, readyPicture, type ReadyPicture } from './pictureFile.ts'
import type { Stored } from './pictures.ts'

export type PictureUpload = { state: 'uploading' | 'failed' | 'done'; progress: number; preview: string | null; error: string; again: boolean }

type Held = { source: File; key: string; ready: ReadyPicture | null; preview: string | null }

const STARTED: PictureUpload = { state: 'uploading', progress: 0, preview: null, error: '', again: false }
const NOT_ADDED = 'This picture wasn’t added. Check your connection, then try again.'

export function usePictureUploads(arrived: () => void) {
  const [uploads, setUploads] = useState<Readonly<Record<string, PictureUpload>>>({})
  const held = useRef(new Map<string, Held>())
  const stored = useRef(new Map<string, Stored>())
  const stop = useRef<AbortController | null>(null)
  const latest = useRef(arrived)
  useEffect(() => { latest.current = arrived })
  useEffect(() => {
    const { current: files } = held
    return () => {
      stop.current?.abort()
      stop.current = null
      if (!available('localFiles')) for (const { preview } of files.values()) if (preview) URL.revokeObjectURL(preview)
    }
  }, [])

  const run = async (id: string, one: Held) => {
    const { signal } = stop.current ??= new AbortController()
    const change = (values: Partial<PictureUpload>) => setUploads(all => ({ ...all, [id]: { ...STARTED, ...all[id], ...values } }))
    change({ state: 'uploading', progress: 0, error: '' })
    try {
      one.ready ??= await readyPicture(one.source)
      if (signal.aborted) return
      const { file, width, height } = one.ready
      one.preview ??= URL.createObjectURL(file)
      stored.current.set(id, { file: '', width, height })
      change({ preview: one.preview })
      latest.current()
      const saved = available('localFiles') ? { id: one.preview }
        : await api().files.upload(file, { idempotencyKey: one.key, signal, onProgress: ({ loaded, total }) => change({ progress: total ? (loaded / total) * 100 : 0 }) }) as { id: string }
      if (signal.aborted) return
      stored.current.set(id, { file: saved.id, width, height })
      change({ state: 'done' })
      latest.current()
    } catch (error) {
      if (signal.aborted) return
      const refused = error instanceof PictureRefused
      change({ state: 'failed', error: refused ? error.message : NOT_ADDED, again: !refused })
    }
  }

  return {
    uploads,
    stored: stored.current as ReadonlyMap<string, Stored>,
    start(id: string, source: File) {
      const one: Held = { source, key: newRequestId('picture'), ready: null, preview: null }
      held.current.set(id, one)
      void run(id, one)
    },
    again(id: string) {
      const one = held.current.get(id)
      if (one) void run(id, one)
    },
  }
}
