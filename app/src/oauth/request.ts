import { createGrantsApi } from '../lib/remote/grants/grants.ts'
import { whenSettled, type Settled } from './settled.ts'

type Api = ReturnType<typeof createGrantsApi>
type Answer = Awaited<ReturnType<Api['open']>>
export type Choice = NonNullable<Parameters<Api['answer']>[1]>
export type Level = Choice['level']

export type Request = {
  app: string
  returnsTo: string
  level: Level
  email: string | null
  workspace: string
  workspaces: readonly { id: string; name: string; slug: string; isOpen: boolean }[]
  projects: readonly { id: string; name: string }[]
  repositories: readonly string[]
}

export type Shown =
  | { state: 'loading' }
  | { state: 'open'; ask: string; request: Request }
  | { state: 'refused'; code: string; message: string }
  | { state: 'signed-out' }
  | { state: 'unreachable' }
  | { state: 'left'; as: 'allowed' | 'denied' | 'faulty' }

export type ConsentEnv = Pick<Api, 'ask' | 'open' | 'answer'> & {
  search: () => string
  show: (path: string) => void
  leave: (address: string) => void
  storage: () => Pick<Storage, 'getItem' | 'setItem'>
  settled: () => Settled
}

export const browser: ConsentEnv = {
  ...createGrantsApi(),
  search: () => location.search,
  show: path => history.replaceState(null, '', path),
  leave: address => location.replace(address),
  storage: () => localStorage,
  settled: () => whenSettled(),
}

const PAGE = '/oauth/authorize'
const SENT = 'legan.oauth.sent-to-log-in'
const KEPT = 20
const FOR_NOW = new Set(['busy', 'network', 'database_busy'])

function mayGoToLogIn(storage: ConsentEnv['storage'], ask: string): boolean {
  try {
    const kept = storage()
    const sent = kept.getItem(SENT)?.split(' ') ?? []
    if (sent.includes(ask)) return false
    kept.setItem(SENT, [ask, ...sent].slice(0, KEPT).join(' '))
    return true
  } catch {
    return false
  }
}

function refused(env: ConsentEnv, ask: string | null, answer: Extract<Answer, { ok: false }>): Shown {
  if (ask && (answer.status === 401 || answer.code === 'workspace_missing')) {
    if (!mayGoToLogIn(env.storage, ask)) return { state: 'signed-out' }
    env.leave('/login?next=' + encodeURIComponent(`${PAGE}?ask=${ask}`))
    return { state: 'loading' }
  }
  if (FOR_NOW.has(answer.code) || !answer.message || answer.status === 500) return { state: 'unreachable' }
  return { state: 'refused', code: answer.code, message: answer.message }
}

export async function readRequest(env: ConsentEnv, ask: string, workspace?: string): Promise<Shown> {
  const opened = await env.open(ask, workspace)
  return opened.ok ? { state: 'open', ask, request: opened.data as Request } : refused(env, ask, opened)
}

export async function openRequest(env: ConsentEnv): Promise<Shown> {
  const search = env.search()
  let ask = /^\?ask=([\w-]{43})$/.exec(search)?.[1]
  if (!ask) {
    const answer = await env.ask(search)
    if (!answer.ok) return refused(env, null, answer)
    const given = answer.data as { ask: string } | { to: string }
    if ('to' in given) {
      env.leave(given.to)
      return { state: 'left', as: 'faulty' }
    }
    ask = given.ask
    env.show(`${PAGE}?ask=${ask}`)
  }
  return readRequest(env, ask)
}

export async function answerRequest(env: ConsentEnv, ask: string, choice: Choice | null): Promise<Shown> {
  const answer = await env.answer(ask, choice)
  if (!answer.ok) return refused(env, ask, answer)
  env.leave((answer.data as { to: string }).to)
  return { state: 'left', as: choice ? 'allowed' : 'denied' }
}
