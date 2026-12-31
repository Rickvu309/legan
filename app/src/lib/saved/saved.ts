import { remote } from '../remote/index.ts'

type Client = NonNullable<ReturnType<typeof remote>>
type Entry = NonNullable<NonNullable<Parameters<Parameters<Client['onQueue']>[0]>[0]>['added']>

export function savedBy(client: Pick<Client, 'onQueue' | 'onRefused'> | null, change: () => void): Promise<boolean> {
  if (!client) {
    change()
    return Promise.resolve(true)
  }
  return new Promise(resolve => {
    const waiting = new Set<Entry>()
    let made = false
    let taken = true
    const finish = () => {
      if (!made || waiting.size) return
      offQueue()
      queueMicrotask(() => {
        if (waiting.size) return
        offRefused()
        resolve(taken)
      })
    }
    const mine = new Set<string>()
    const offRefused = client.onRefused(m => { if (mine.has(m.mutationId)) taken = false })
    const offQueue = client.onQueue(news => {
      if (!made && news?.added) {
        waiting.add(news.added)
        mine.add(news.added.m.mutationId)
      }
      if (!news?.dropped || !waiting.delete(news.dropped)) return
      if (!news.dropped.sent) taken = false
      finish()
    })
    try {
      change()
    } finally {
      made = true
      finish()
    }
  })
}

export const whenSaved = (change: () => void, done: () => void): void => void savedBy(remote(), change).then(taken => { if (taken) done() })
