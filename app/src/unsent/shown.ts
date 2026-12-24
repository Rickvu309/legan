import type { createAuthApi } from '../lib/remote/auth.ts'
import type { LeftText } from './names.ts'

export type Answer = Awaited<ReturnType<ReturnType<typeof createAuthApi>['session']>>
export type Shown = { state: 'checking' | 'failed' | 'signed-out' } | { state: 'signed-in'; email: string; left: LeftText[] }

export function shownAfter(before: Shown, answer: Answer, left: (account: string) => LeftText[]): Shown {
  if (answer.status === 401) return { state: 'signed-out' }
  const account = answer.ok ? (answer.data as { account?: { id: string; email: string } } | null)?.account : null
  try {
    if (account) return { state: 'signed-in', email: account.email, left: left(account.id) }
  } catch {}
  return before.state === 'signed-in' ? before : { state: 'failed' }
}
