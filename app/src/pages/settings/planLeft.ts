import type { AgentAccount, PlansLeft } from '../../../../shared/index.ts'
import { windowLines } from '../../lib/planWindows/planWindows.ts'
import { api, remote } from '../../lib/remote/index.ts'

export const planCalls = {
  left: async (): Promise<PlansLeft | null> => (remote() ? api().request<PlansLeft>('GET', '/machines/left') : null),
}

const ASK_AGAIN_MS = 5 * 60_000

export function followLeft(show: (left: PlansLeft | null) => void): () => void {
  let open = true
  let requested = 0
  let shown = 0
  let again: ReturnType<typeof setTimeout> | undefined
  const ask = () => {
    clearTimeout(again)
    if (document.visibilityState !== 'visible') return
    again = setTimeout(ask, ASK_AGAIN_MS)
    const request = ++requested
    planCalls.left().then(answer => {
      if (!open || request < shown) return
      shown = request
      show(answer)
    }, () => {})
  }
  ask()
  document.addEventListener('visibilitychange', ask)
  return () => {
    open = false
    clearTimeout(again)
    document.removeEventListener('visibilitychange', ask)
  }
}

const PLANS = new Set(['claude.ai', 'chatgpt', 'oauth_token'])

export const hasPlan = ({ method, address }: AgentAccount): boolean => PLANS.has(method) && !address?.custom

export function leftLines(left: PlansLeft | null, source: string | null, now: Date = new Date()): string[] {
  if (!left) return []
  return windowLines(left.plans.find(plan => plan.source === source)?.windows ?? [], now)
}
