import { slugFromName, slugShaped } from '../lib/address.ts'
import { shownHost } from '../lib/mode.ts'
import type { AuthRefusal, AuthResult, SignInAuth } from './live.ts'

export type DemoWorkspace = { slug: string; name: string }

export type DemoState = {
  email: string
  code: string | null
  used: (string | null)[]
  expired: boolean
  token: number
  account: string | null
  workspace: DemoWorkspace | null
  newAccount: boolean
  taken: Set<string>
}

export type DemoAnswer = { account: { id: string; email: string | null }; workspace: DemoWorkspace | null }

export type DemoBackend = {
  auth: SignInAuth
  reset: () => void
  readonly state: DemoState
  subscribe: (fn: () => void) => () => boolean
  expire: () => void
  startAs: (start: { newAccount: boolean }) => void
  google: (email: string) => DemoAnswer
}

const TAKEN = ['kestrel-co']
const RESERVED = ['admin', 'api', 'app', 'login', 'signup']
const DEMO_WAIT = 450

const ok = (status: number, data: unknown): AuthResult => ({ ok: true, status, data })
const refuse = (status: number, code: string, extra: Partial<AuthRefusal> = {}): AuthRefusal => ({ ok: false, status, code, retryAfter: 0, message: '', suggestion: null, ...extra })

function freeFrom(slug: string, taken: ReadonlySet<string>): string {
  for (let n = 2; ; n++) if (!taken.has(`${slug}-${n}`)) return `${slug}-${n}`
}

export function createDemoBackend({ wait = DEMO_WAIT, newCode = () => String(100000 + Math.floor(Math.random() * 900000)) }: { wait?: number; newCode?: () => string } = {}): DemoBackend {
  const listeners = new Set<() => void>()
  let state: DemoState
  const reset = (): void => {
    state = { email: '', code: null, used: [], expired: false, token: 0, account: null, workspace: null, newAccount: false, taken: new Set(TAKEN) }
    listeners.forEach(fn => fn())
  }
  reset()
  const change = (changes: Partial<DemoState>): void => {
    state = { ...state, ...changes }
    listeners.forEach(fn => fn())
  }
  const answer = (): DemoAnswer => ({ account: { id: 'acct_demo', email: state.account }, workspace: state.workspace })
  const signIn = (): AuthResult => {
    change({ account: state.email, used: [...state.used, state.code], code: null })
    if (!state.newAccount) change({ workspace: { slug: 'kestrel-co', name: 'Kestrel Co' } })
    return ok(200, answer())
  }

  const opens = (token: string): boolean => token === 'demo-' + state.token && state.code !== null && !state.expired
  const pause = (): Promise<void> => new Promise(done => setTimeout(done, wait))
  const auth: SignInAuth = {
    async session() {
      await pause()
      return state.account ? ok(200, answer()) : refuse(401, 'unauthenticated')
    },
    async start(email) {
      await pause()
      const used = state.code ? [...state.used, state.code] : state.used
      change({ email: email.toLowerCase(), code: newCode(), used, expired: false, token: state.token + 1 })
      return ok(204, null)
    },
    async openLink(token) {
      await pause()
      return opens(token) ? ok(200, { email: state.email }) : refuse(400, 'auth_code_invalid')
    },
    async verify(proof) {
      await pause()
      if (proof.token) return opens(proof.token) ? signIn() : refuse(400, 'auth_code_invalid')
      return proof.code === state.code && !state.expired && proof.email === state.email ? signIn() : refuse(400, 'auth_code_invalid')
    },
    async workspace(details) {
      await pause()
      if (!state.account) return refuse(401, 'unauthenticated')
      const slug = details.slug ?? slugFromName(details.name, state.account)
      if (!slugShaped(slug)) return refuse(400, 'slug_invalid', { message: 'Use 3 to 32 lowercase letters, numbers or hyphens, starting and ending with a letter or number.' })
      if (RESERVED.includes(slug)) return refuse(400, 'slug_reserved', { message: `${shownHost()}/${slug} is reserved.`, suggestion: freeFrom(slug, state.taken) })
      if (state.taken.has(slug)) return refuse(409, 'slug_taken', { message: `${shownHost()}/${slug} is taken.`, suggestion: freeFrom(slug, state.taken) })
      change({ workspace: { slug, name: details.name.trim() }, taken: new Set([...state.taken, slug]) })
      return ok(201, answer())
    },
  }

  return {
    auth,
    reset,
    get state() { return state },
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    expire: () => change({ expired: true }),
    startAs: ({ newAccount }) => change({ newAccount, account: null, workspace: null }),
    google: email => {
      change({ email, account: email })
      if (!state.newAccount) change({ workspace: { slug: 'kestrel-co', name: 'Kestrel Co' } })
      return answer()
    },
  }
}
