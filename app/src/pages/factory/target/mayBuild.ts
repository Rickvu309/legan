import { useMemo, useState, useSyncExternalStore } from 'react'
import { remote } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import type { Access } from '../calls.ts'

type Answer = Pick<Access, 'mayBuild' | 'mayTest'>

type Asked = { failed: boolean; asking: boolean }

export type BuildAccess = Asked & { mayBuild: boolean | null; retry: () => void }

const waits = [5000, 15_000, 45_000]

const BACK = ['online', 'focus']

export function createAccess(send: () => Promise<Answer>, connection: EventTarget = globalThis) {
  const readers = new Set<() => void>()
  let known: Answer | null = null
  const watchers = new Set<() => void>()
  let state: Asked = { failed: false, asking: false }
  let retry = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const put = (next: Asked) => {
    state = next
    for (const tell of watchers) tell()
  }

  const ask = () => {
    if ((known && known.mayBuild !== false) || state.asking) return
    put({ ...state, asking: true })
    send().then(answer => {
      known = answer
      put({ failed: false, asking: false })
      for (const tell of readers) tell()
    }, () => {
      put({ failed: true, asking: false })
      const delay = waits[retry]
      if (readers.size && delay !== undefined) {
        retry++
        timer = setTimeout(ask, delay)
      }
    })
  }

  const restart = () => {
    clearTimeout(timer)
    retry = 0
    ask()
  }

  return {
    read: () => known,
    state: () => state,
    retry: restart,
    watch(tell: () => void) {
      watchers.add(tell)
      return () => { watchers.delete(tell) }
    },
    subscribe(tell: () => void) {
      readers.add(tell)
      if (readers.size === 1) for (const type of BACK) connection.addEventListener(type, restart)
      restart()
      return () => {
        readers.delete(tell)
        if (!readers.size) {
          clearTimeout(timer)
          for (const type of BACK) connection.removeEventListener(type, restart)
        }
      }
    },
  }
}

const request = () => factoryApi().access()
const shared = createAccess(request)

const useShared = () => useState(() => remote() ? shared : createAccess(request))[0]

function useAnswer(): Answer | null {
  const access = useShared()
  return useSyncExternalStore(access.subscribe, access.read)
}

export const buildAnswer = (answer: Answer | null): boolean | null => answer && (answer.mayBuild ?? true)

export const useBuildAnswer = (): boolean | null => buildAnswer(useAnswer())

export function useBuildAccess(): BuildAccess {
  const access = useShared()
  const mayBuild = buildAnswer(useSyncExternalStore(access.subscribe, access.read))
  const asked = useSyncExternalStore(access.watch, access.state)
  return useMemo(() => ({ mayBuild, ...asked, retry: access.retry }), [mayBuild, asked, access])
}

export const useMayBuild = (): boolean => useBuildAnswer() ?? true

export const useMayTest = (): boolean => useAnswer()?.mayTest === true
