import type { WaitingItem } from '../../../../shared/index.ts'
import { isLive } from '../../lib/agent/agentSession.ts'
import { currentSaveState } from '../../lib/remote/index.ts'
import { getState, subscribe } from '../../lib/store.ts'

const LOOK_MS = 1000
const LOOKS = 3

export type LetGo = { item?: WaitingItem | undefined; stuck?: 'lost' | 'unreachable' | 'ended' }

const isOnline = (): boolean => currentSaveState().online

export const letGo = (session: string, requestId: string, online = isOnline): Promise<LetGo> => new Promise(resolve => {
  let looks = 0
  const read = () => {
    const chat = getState().agentSessions.find(({ id }) => id === session)
    return { item: chat?.line?.find(one => one.requestId === requestId), runs: chat?.runs ?? [] }
  }
  const end = (answer: LetGo) => {
    clearInterval(timer)
    stop()
    resolve(answer)
  }
  const look = () => {
    const { item } = read()
    if (item?.state !== 'handed') end({ item })
  }
  const timer = setInterval(() => {
    const { item, runs } = read()
    const run = runs.find(({ id }) => id === item?.run)
    const stuck = !online() ? 'unreachable' : run?.state === 'lost' ? 'lost' : isLive(run) ? null : 'ended'
    looks = stuck ? looks + 1 : 0
    if (stuck && looks >= LOOKS) end({ stuck })
  }, LOOK_MS)
  const stop = subscribe(look)
  look()
})
