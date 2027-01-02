import { useEffect } from 'react'
import type { BotState } from '../../../../shared/index.ts'
import { available } from '../../lib/available.ts'
import { api } from '../../lib/remote/index.ts'
import { getState, update } from '../../lib/store.ts'

const IDLE_WITHIN_MS = 2000

let reading: Promise<boolean | null> | null = null

export function readConversation(): Promise<boolean | null> {
  if (!available('personalWorkspace', getState())) return Promise.resolve(false)
  reading ??= api().request<BotState>('GET', '/bot/state').then(({ on, subagents = false, linesUp = false }) => {
    if (getState().conversation !== on || getState().subagentsHere !== subagents || getState().linesUp !== linesUp) update({ conversation: on, subagentsHere: subagents, linesUp })
    return on
  }, () => null).finally(() => { reading = null })
  return reading
}

export function useConversationAtStart(): void {
  useEffect(() => {
    if (!available('conversation', getState())) return undefined
    const read = () => { if (getState().conversation === undefined) void readConversation() }
    if (typeof requestIdleCallback !== 'function') {
      const timer = setTimeout(read, IDLE_WITHIN_MS / 2)
      return () => clearTimeout(timer)
    }
    const idle = requestIdleCallback(read, { timeout: IDLE_WITHIN_MS })
    return () => cancelIdleCallback(idle)
  }, [])
}
