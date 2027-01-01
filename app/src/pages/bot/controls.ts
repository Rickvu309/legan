import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { BotEntry, BotNotices, BotNoticesChange } from '../../../../shared/index.ts'
import { whenText } from '../../lib/when.ts'
import type { Source } from './conversation.ts'
import { whyOf } from './words.ts'

export type Controls = { status: 'loading' | 'failed' | 'ready'; now: BotNotices | null; why?: string }

type Settled = (wanted: BotNoticesChange, now: BotNotices) => BotNotices

export const guess: Settled = ({ kinds, quiet, dailyLimit, note, destination, pause, zone, mayRead }, now) => ({
  ...now,
  kinds: { ...now.kinds, ...kinds },
  ...(quiet && { quiet }),
  ...(dailyLimit && { dailyLimit }),
  ...(note !== undefined && { note, noteTakesOver: note !== null && now.noteTakesOver }),
  ...(destination && { destination }),
  ...(pause === 'off' && { pause: null }),
  ...(zone !== undefined && { zone: { ...now.zone, own: zone } }),
  ...(mayRead !== undefined && now.reads && { reads: { ...now.reads, on: mayRead } }),
})

export function createControls({ notices, changeNotices }: Pick<Source, 'notices' | 'changeNotices'>, failed: (error: unknown) => void) {
  let state: Controls = { status: 'loading', now: null }
  let saved: BotNotices | null = null
  let waiting: BotNoticesChange[] = []
  let stale = false
  let busy = false
  const watchers = new Set<() => void>()

  function set(next: Partial<Controls>): void {
    state = { ...state, ...next }
    for (const watcher of watchers) watcher()
  }

  const show = () => saved && set({ status: 'ready', now: waiting.reduce((now, wanted) => guess(wanted, now), saved) })

  async function catchUp(): Promise<void> {
    if (busy) return
    busy = true
    while (waiting.length || stale) {
      const [wanted] = waiting
      try {
        if (!wanted) stale = false
        saved = await (wanted ? changeNotices(wanted) : notices())
      } catch (error) {
        if (wanted) failed(error)
        else if (!saved) set({ status: 'failed', why: whyOf(error) })
      }
      if (wanted) waiting = waiting.slice(1)
      show()
    }
    busy = false
  }

  function read(): Promise<void> {
    stale = true
    return catchUp()
  }

  return {
    get: () => state,
    subscribe(watcher: () => void) {
      watchers.add(watcher)
      return () => void watchers.delete(watcher)
    },
    read,
    retry() {
      set({ status: 'loading' })
      return read()
    },
    change(wanted: BotNoticesChange): Promise<void> {
      waiting = [...waiting, wanted]
      show()
      return catchUp()
    },
  }
}

export const saidIn = (entries: readonly BotEntry[]): string => [entries.at(-1), ...entries.filter(entry => entry.content['less'])].map(entry => entry?.id).join()

export function useControls(source: Source, said: string, failed: (error: unknown) => void) {
  const store = useMemo(() => createControls(source, failed), [source, failed])
  useEffect(() => { void store.read() }, [store, said])
  return { ...useSyncExternalStore(store.subscribe, store.get), change: store.change, retry: store.retry }
}

export function mayDo(on: boolean, { connected, reads }: Pick<BotNotices, 'connected' | 'reads'>, now: Date = new Date()): { read: string[]; run: string[] } {
  const { telegram, email } = connected
  const ways = [telegram && 'on Telegram', email && 'by email'].filter(Boolean).join(' or ')
  const used = reads?.lastAt ? ` (last looked up ${whenText(reads.lastAt, { mid: true, now })})` : ''
  return {
    read: [...(reads?.on === false ? (on ? ['The title and status of issues you start or answer here'] : []) : [`Your issues, projects and documents, except private issues${used}`, 'Your slides and files']), ...(on ? ['Messages and files you send me'] : telegram ? ['Messages and files you send me on Telegram'] : []), ...(email ? ['Email you forward to me'] : [])],
    run: [...(on ? ['Run work you ask for on your computer'] : ways ? [`Run work you send me ${ways}`] : []), 'Send the notices you choose'],
  }
}
