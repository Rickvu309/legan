import { useState, useSyncExternalStore } from 'react'
import { remote } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import type { Access } from '../calls.ts'

type Answer = Pick<Access, 'mayBuild' | 'mayTest'>

export function createAccess(send: () => Promise<Answer>, connection: EventTarget = globalThis) {
  const readers = new Set<() => void>()
  let known: Answer | null = null
  let asking = false

  const ask = () => {
    if (known || asking) return
    asking = true
    send().then(answer => {
      asking = false
      known = answer
      for (const tell of readers) tell()
    }, () => { asking = false })
  }

  return {
    read: () => known,
    subscribe(tell: () => void) {
      readers.add(tell)
      if (readers.size === 1) connection.addEventListener('online', ask)
      ask()
      return () => {
        readers.delete(tell)
        if (!readers.size) connection.removeEventListener('online', ask)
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
