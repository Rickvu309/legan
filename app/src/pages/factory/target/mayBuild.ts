import { useState, useSyncExternalStore } from 'react'
import { remote } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import type { Access } from '../calls.ts'

type Answer = Pick<Access, 'mayBuild' | 'mayTest'>

const waits = [5000, 15_000, 45_000]

export function createAccess(send: () => Promise<Answer>, connection: EventTarget = globalThis) {
  const readers = new Set<() => void>()
  let known: Answer | null = null
  let asking = false
  let retry = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const ask = () => {
    if (known || asking) return
    asking = true
    send().then(answer => {
      asking = false
      known = answer
      for (const tell of readers) tell()
    }, () => {
      asking = false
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
    subscribe(tell: () => void) {
      readers.add(tell)
      if (readers.size === 1) connection.addEventListener('online', restart)
      restart()
      return () => {
        readers.delete(tell)
        if (!readers.size) {
          clearTimeout(timer)
          connection.removeEventListener('online', restart)
        }
      }
    },
  }
}

const request = () => factoryApi().access()
const shared = createAccess(request)

function useAnswer(): Answer | null {
  const [access] = useState(() => remote() ? shared : createAccess(request))
  return useSyncExternalStore(access.subscribe, access.read)
}

export function useBuildAnswer(): boolean | null {
  const answer = useAnswer()
  return answer && (answer.mayBuild ?? true)
}

export const useMayBuild = (): boolean => useBuildAnswer() ?? true

export const useMayTest = (): boolean => useAnswer()?.mayTest === true
