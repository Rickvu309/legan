import { createGrantsApi } from '../lib/remote/grants/grants.ts'
import { whenSettled, type Settled } from './settled.ts'

type Api = ReturnType<typeof createGrantsApi>
type Answer = Awaited<ReturnType<Api['open']>>
export type Choice = NonNullable<Parameters<Api['answer']>[1]>
export type Level = Choice['level']

export type Request = {
  app: string
  isNamed: boolean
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
  | { state: 'faulty'; fault: string; returnsTo: string; to: string }
  | { state: 'log-in-first'; search: string }
  | { state: 'signed-out' }
  | { state: 'unreachable' }
  | { state: 'left'; as: 'allowed' | 'denied' | 'faulty' }

export type ConsentEnv = Pick<Api, 'ask' | 'open' | 'answer'> & {
  search: () => string
  show: (path: string) => void
  leave: (address: string) => void
  storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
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
const WAITING = 'legan.oauth.waits-for-log-in'
const KEPT = 20
const FOR_NOW = new Set(['busy', 'network', 'database_busy'])

const loginFor = (ask: string): string => '/login?next=' + encodeURIComponent(`${PAGE}?ask=${ask}`)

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
    env.leave(loginFor(ask))
    return { state: 'loading' }
  }
  if (FOR_NOW.has(answer.code) || !answer.message || answer.status === 500) return { state: 'unreachable' }
  return { state: 'refused', code: answer.code, message: answer.message }
}

const openedAs = (env: ConsentEnv, ask: string, answer: Answer): Shown =>
  answer.ok ? { state: 'open', ask, request: answer.data as Request } : refused(env, ask, answer)

export async function readRequest(env: ConsentEnv, ask: string, workspace: string, isLate: () => boolean): Promise<Shown | null> {
  const answer = await env.open(ask, workspace)
  return isLate() ? null : openedAs(env, ask, answer)
}

const waitingIn = (kept: ReturnType<ConsentEnv['storage']>): string[] => kept.getItem(WAITING)?.split('\n').filter(Boolean) ?? []

export function logInFirst(env: ConsentEnv, search: string): Shown {
  const place = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replace('=', '')
  try {
    const kept = env.storage()
    kept.setItem(WAITING, [`${place} ${search}`, ...waitingIn(kept)].slice(0, KEPT).join('\n'))
  } catch {
    return { state: 'signed-out' }
  }
  env.leave(loginFor(place))
  return { state: 'loading' }
}

function waitingAt(storage: ConsentEnv['storage'], place: string | undefined): string | null {
  try {
    const kept = place && waitingIn(storage()).find(one => one.startsWith(`${place} `))
    return kept ? kept.slice(place.length + 1) : null
  } catch {
    return null
  }
}

function forget(storage: ConsentEnv['storage'], place: string): void {
  try {
    const kept = storage()
    const others = waitingIn(kept).filter(one => !one.startsWith(`${place} `))
    if (others.length) kept.setItem(WAITING, others.join('\n'))
    else kept.removeItem(WAITING)
  } catch {
    return
  }
}

export async function openRequest(env: ConsentEnv): Promise<Shown> {
  const search = env.search()
  let ask = /^\?ask=([\w-]{43})$/.exec(search)?.[1]
  const waiting = waitingAt(env.storage, ask)
  if (!ask || waiting !== null) {
    const answer = await env.ask(waiting ?? search)
    if (!answer.ok) {
      if (answer.code !== 'log_in_first') return refused(env, null, answer)
      return waiting === null ? { state: 'log-in-first', search } : { state: 'signed-out' }
    }
    if (ask && waiting !== null) forget(env.storage, ask)
    const given = answer.data as { ask: string } | { fault: string; returnsTo: string; to: string }
    if ('to' in given) return { state: 'faulty', ...given }
    ask = given.ask
    env.show(`${PAGE}?ask=${ask}`)
  }
  return openedAs(env, ask, await env.open(ask))
}

export async function answerRequest(env: ConsentEnv, ask: string, choice: Choice | null): Promise<Shown> {
  const answer = await env.answer(ask, choice)
  if (!answer.ok) return refused(env, ask, answer)
  env.leave((answer.data as { to: string }).to)
  return { state: 'left', as: choice ? 'allowed' : 'denied' }
}
