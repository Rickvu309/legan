import { useEffect, useState } from 'react'
import { newRequestId } from '../../../lib/remote/index.ts'
import { createRequests } from './requests.ts'

const requests = createRequests(() => newRequestId('attempt'))

const ARRIVES_WITHIN_MS = 4000

export type Send = (subject: string, call: (requestId: string) => Promise<unknown>, failed: (error: unknown) => void) => void

export function useSend(settledBy: unknown): { busy: boolean; send: Send } {
  const [busy, setBusy] = useState<'sending' | 'sent' | null>(null)
  useEffect(() => setBusy(null), [settledBy])
  useEffect(() => {
    if (busy !== 'sent') return
    const timer = setTimeout(() => setBusy(null), ARRIVES_WITHIN_MS)
    return () => clearTimeout(timer)
  }, [busy])
  const send: Send = (subject, call, failed) => {
    if (busy) return
    setBusy('sending')
    requests.send(subject, call).then(() => setBusy(now => now && 'sent'), (error: unknown) => {
      setBusy(null)
      failed(error)
    })
  }
  return { busy: busy !== null, send }
}
