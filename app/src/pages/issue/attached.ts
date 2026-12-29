import type { remote } from '../../lib/remote/index.ts'

type Client = NonNullable<ReturnType<typeof remote>>
type Change = { collection: string; id: string; data?: unknown }

const holdsFile = ({ collection, id, data }: Change, issue: string, fileId: string): boolean => {
  if (collection !== 'issues' || id !== issue) return false
  const files = (data as { files?: unknown } | null | undefined)?.files
  return Array.isArray(files) && files.some((file: { fileId?: unknown } | null) => file?.fileId === fileId)
}

export function whenAttached(client: Pick<Client, 'onQueue' | 'onRefused'>, issue: string, fileId: string): Promise<'taken' | 'refused' | 'gone'> {
  return new Promise(resolve => {
    let refused = false
    const offRefused = client.onRefused((change, _reason, info) => { if (holdsFile(change, issue, fileId)) refused = info.told = true })
    const offQueue = client.onQueue(change => {
      const dropped = change?.dropped
      if (!dropped || !holdsFile(dropped.m, issue, fileId)) return
      offQueue()
      queueMicrotask(() => {
        offRefused()
        resolve(refused ? 'refused' : dropped.sent ? 'taken' : 'gone')
      })
    })
  })
}
