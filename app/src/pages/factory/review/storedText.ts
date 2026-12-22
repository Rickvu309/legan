import { useEffect, useState } from 'react'
import { api, remote } from '../../../lib/remote/index.ts'
import { storedTexts } from './reviewApi.ts'

export type StoredText = { state: 'missing' } | { state: 'loading' } | { state: 'failed'; retry: () => void } | { state: 'ready'; text: string; cut: boolean }

async function read(id: string, limit: number, signal: AbortSignal): Promise<{ text: string; cut: boolean }> {
  if (!remote()) return storedTexts.read(id, limit)
  const file = await api().files.read(id, { signal })
  return { text: await file.slice(0, limit).text(), cut: file.size > limit }
}

export function useStoredText(id: string | null, limit: number, wanted = true): StoredText {
  const [held, setHeld] = useState<{ id: string; result: { text: string; cut: boolean } | null } | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!id || !wanted) return
    const controller = new AbortController()
    read(id, limit, controller.signal).then(result => setHeld({ id, result }), () => {
      if (!controller.signal.aborted) setHeld({ id, result: null })
    })
    return () => controller.abort()
  }, [id, limit, wanted, tries])
  if (!id) return { state: 'missing' }
  if (held?.id !== id) return { state: 'loading' }
  if (held.result) return { state: 'ready', ...held.result }
  return { state: 'failed', retry: () => {
    setHeld(null)
    setTries(n => n + 1)
  } }
}
