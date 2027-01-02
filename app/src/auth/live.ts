import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { safeNext, slugFromName, slugShaped, workspaceAddress } from '../lib/address.ts'
import { codeDigits } from '../lib/mailCode/index.ts'
import { createAuthApi } from '../lib/remote/auth.ts'
import type { Join } from './join/Join.tsx'
import { PRODUCT_AT, type Product } from './products.ts'
import { COPY, UNREACHABLE, cleanSlug, codeFailure, emailProblem, startMessage } from './copy.ts'

export type Step = 'join' | 'email' | 'code' | 'workspace' | 'link' | 'again' | 'still-in'

export type AuthRefusal = { ok: false; status: number; code: string; retryAfter?: number; message?: string; suggestion?: string | null }

export type AuthResult = { ok: true; status: number; data: unknown } | AuthRefusal

export type Goal = { app?: string; next?: string }

export type SignInAuth = {
  signOut?(account: string, signIn?: string): Promise<AuthResult>
  invitations?: ReturnType<typeof createAuthApi>['invitations']
  session(): Promise<AuthResult>
  start(email: string, goal?: Goal): Promise<AuthResult>
  openLink(token: string): Promise<AuthResult>
  verify(proof: { token?: string; email?: string; code?: string }, mode?: 'once'): Promise<AuthResult>
  workspace(details: { name: string; slug?: string }, account?: string): Promise<AuthResult>
}

export type SignInPlace = { pathname: string; search: string; hash: string; origin: string }

export type SignInEnv = {
  auth: SignInAuth
  location: () => SignInPlace
  replaceAddress: (path: string) => void
  leave: (path: string) => void
  now: () => number
  shows?: () => string | null
  wasBehind?: () => boolean
  methodKey?: string
}

export type SessionData = { signIn?: string; missed?: boolean; account?: { id?: string; email?: string | null } | null; workspace?: { slug?: string } | null; onward?: string } | null | undefined

type Method = 'email' | 'google'

export type EmailProps = {
  email?: string
  notice?: string
  product?: Product | undefined
  error?: string
  busy?: boolean
  focus?: number
  signup?: boolean
  switchHref?: string
  lastMethod?: Method | null
  onForget?: () => void
  onGoogle?: () => void
  onEmailChange: (email: string) => void
  onSubmit: () => void
}

export type CodeProps = {
  retryCode?: boolean
  email?: string
  code?: string
  error?: string
  status?: string
  busy?: boolean
  focus?: number
  wait?: number
  resending?: boolean
  onCodeChange: (value: string) => void
  onSubmit: () => void
  onResend: () => void
  onChangeEmail: () => void
}

export type WorkspaceProps = {
  email?: string
  onChangeEmail?: () => void
  notice?: string
  name?: string
  address?: string
  slug?: string
  editing?: boolean
  nameError?: string
  slugError?: string
  busy?: boolean
  focus?: number
  onNameChange: (name: string) => void
  onSlugChange: (value: string) => void
  onSubmit: () => void
}

export type LinkProps = {
  email?: string
  failed?: boolean
  error?: string
  busy?: boolean
  focus?: number
  onSubmit: () => void
  onRetry: () => void
  onChangeEmail: () => void
}

export type AgainProps = { onRetry: () => void }

export type StillInProps = { href: string } | { retry: () => void; busy: boolean }

export type StepProps = { join: ComponentProps<typeof Join>; email: EmailProps; code: CodeProps; workspace: WorkspaceProps; link: LinkProps; again: AgainProps; 'still-in': StillInProps }

export type SignInFlow = {
  step: Step
  props: StepProps[Step]
  openLink: (token: string) => Promise<void>
  verified: (answer: SessionData, method: Method) => void
}

type SignIn = {
  step: Step
  focus: number
  email: string
  emailError: string
  emailBusy: boolean
  address: string
  code: string
  codeError: string
  retryCode: boolean
  codeBusy: boolean
  status: string
  resending: boolean
  wait: number
  linkEmail: string
  linkFailed: boolean
  linkError: string
  linkBusy: boolean
  join?: StepProps['join']
  workspaceNotice?: string
  accountId?: string
  signIn?: string
  signingOut?: boolean
  accountEmail: string
  name: string
  slug: string
  editing: boolean
  nameError: string
  slugError: string
  workspaceBusy: boolean
}

type Changes = Partial<SignIn>

const FREE = { emailBusy: false, codeBusy: false, linkBusy: false, workspaceBusy: false } satisfies Changes

const SLUG_REFUSALS = ['slug_taken', 'slug_reserved', 'slug_invalid']
const RESEND_WAIT = 60
const SECOND_LOOK_MS = 2000

const api = createAuthApi()
const browser: SignInEnv = {
  auth: api,
  methodKey: 'legan.last-sign-in',
  wasBehind: api.wasBehind,
  location: () => globalThis.location,
  replaceAddress: (path: string) => history.replaceState(null, '', path),
  leave: (path: string) => location.replace(path),
  now: () => Date.now(),
  shows: () => document.querySelector<HTMLMetaElement>('meta[name="legan-sign-in"]')?.content ?? null,
}

const OPEN = '/login?open'

function consentIn({ search, origin }: SignInPlace): string | null {
  const next = safeNext(new URLSearchParams(search).get('next'), origin)
  return next?.startsWith('/oauth/') ? next : null
}

function goalIn(place: SignInPlace): Goal {
  const params = new URLSearchParams(place.search)
  const app = params.get('app')
  const next = params.get('next')
  if (app) return { app, ...(next ? { next } : {}) }
  const consent = consentIn(place)
  return consent ? { next: consent } : {}
}

const productAt = (place: SignInPlace): Product | undefined => PRODUCT_AT.get(goalIn(place).app ?? new URL(place.origin).hostname.split('.')[0]!)

function onwardFrom(place: SignInPlace): string | null {
  const goal = goalIn(place)
  return goal.app ? `${OPEN}&${new URLSearchParams(goal)}` : null
}

const START: SignIn = {
  step: 'email', focus: 0,
  email: '', emailError: '', emailBusy: false,
  address: '', code: '', codeError: '', retryCode: false, codeBusy: false, status: '', resending: false, wait: 0,
  linkEmail: '', linkFailed: false, linkError: '', linkBusy: false,
  accountEmail: '', name: '', slug: '', editing: false, nameError: '', slugError: '', workspaceBusy: false,
}

function readMethod(key?: string): Method | null {
  try {
    const value = key && localStorage.getItem(key)
    if (value === 'email' || value === 'google') return value
  } catch {}
  return null
}

function useLastMethod(key?: string) {
  const [method, setMethod] = useState(() => readMethod(key))
  useEffect(() => {
    const refresh = () => setMethod(readMethod(key))
    window.addEventListener('storage', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [key])
  const remember = (value: Method | null) => {
    if (!key) return
    setMethod(value)
    try {
      if (value) localStorage.setItem(key, value)
      else localStorage.removeItem(key)
    } catch {}
  }
  return [method, remember] as const
}

export function useLiveSignIn(env: SignInEnv = browser): SignInFlow {
  const [state, setState] = useState<SignIn>(() => {
    const shows = env.shows?.()
    return shows === 'again' || shows === 'still-in' ? { ...START, step: shows } : START
  })
  const [notice] = useState(() => (state.step === 'email' && env.wasBehind?.() ? COPY.mayBeLeft : ''))
  const { pathname, search } = env.location()
  const signup = pathname === '/signup' || pathname === '/signup/'
  const [lastMethod, remember] = useLastMethod(env.methodKey)
  const current = useRef(state)
  current.current = state
  const unlockAt = useRef(0)
  const onward = useRef<string | null>(null)
  const link = useRef('')
  const left = useRef(false)
  const set = (changes: Changes | ((s: SignIn) => Changes)): void => setState(s => {
    const next = { ...s, ...(typeof changes === 'function' ? changes(s) : changes) }
    current.current = next
    return next
  })
  const refocus = (changes: Changes): void => set(s => ({ ...changes, focus: s.focus + 1 }))

  const tick = () => set({ wait: Math.max(0, Math.ceil((unlockAt.current - env.now()) / 1000)) })
  const lockResend = (seconds: number): void => {
    unlockAt.current = env.now() + seconds * 1000
    tick()
  }
  const counting = state.step === 'code' && state.wait > 0
  useEffect(() => {
    if (!counting) return
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [counting])

  const toEmail = (emailError = '') => refocus({ ...FREE, step: 'email', join: undefined, accountId: undefined, emailError, wait: 0 })

  type Lookup = { account: string }
  const looking = useRef<Lookup | null>(null)
  const secondLook = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const expired = () => {
    looking.current = null
    onward.current = null
    refocus({ ...START, join: undefined, accountId: undefined, signingOut: false, signIn: undefined, workspaceNotice: undefined, emailError: COPY.sessionExpired })
  }
  const changeAccount = async () => {
    const { accountId, signIn, signingOut } = current.current
    if (signingOut) return
    if (!accountId || !signIn || !env.auth.signOut) return expired()
    set({ step: 'still-in', signingOut: true, join: undefined })
    const result = await env.auth.signOut(accountId, signIn).catch(() => null)
    if (left.current || current.current.accountId !== accountId) return
    if (result?.ok || result?.status === 401) return env.leave('/logout?ended')
    if (result?.status === 409 || result?.status === 412) return expired()
    set({ signingOut: false })
  }
  const setup = async (answer: SessionData) => {
    clearTimeout(secondLook.current)
    const email = answer?.account?.email || current.current.address
    const id = answer?.account?.id
    const toWorkspace = (workspaceNotice = '') => refocus({
      ...FREE, step: 'workspace', join: undefined, workspaceNotice, accountId: id, signIn: answer?.signIn, accountEmail: email,
      name: '', slug: '', editing: false, nameError: '', slugError: '', wait: 0,
    })
    if (!id || !env.auth.invitations) return toWorkspace()
    if (looking.current?.account === id) return
    const lookup: Lookup = { account: id }
    looking.current = lookup
    set({ accountId: id, emailBusy: true, linkBusy: true, codeBusy: true })
    const { list, answer: respond } = env.auth.invitations(id)
    const inbox = await list().catch(() => null)
    if (left.current || looking.current !== lookup) return
    if (inbox === 'expired') return expired()
    looking.current = null
    if (!inbox?.invitations.length) return toWorkspace()
    const active = () => !left.current && current.current.join === join
    const join: StepProps['join'] = {
      inbox, email, answer: respond, onChangeEmail: changeAccount,
      leave: path => { if (active()) env.leave(path) },
      onExpired: () => { if (active()) expired() },
      onCreate: notice => { if (active()) toWorkspace(notice) },
      list: async () => {
        const session = await env.auth.session().catch(() => null)
        if (!active()) return null
        if (!session?.ok) return session?.status === 401 ? 'expired' : null
        const data = session.data as SessionData
        if (data?.account?.id !== id) return 'expired'
        if (!data.workspace?.slug) return list()
        enter(data)
        return null
      },
    }
    refocus({ ...FREE, step: 'join', accountId: id, signIn: answer?.signIn, join })
  }

  const enter = (answer: SessionData): void => {
    if (answer?.onward?.startsWith(OPEN + '&')) onward.current = answer.onward
    if (answer?.workspace?.slug) {
      const where = env.location()
      const ahead = onward.current ?? onwardFrom(where) ?? consentIn(where)
      const next = safeNext(new URLSearchParams(where.search).get('next'), where.origin)
      env.leave(ahead ?? (answer.missed && next ? next : workspaceAddress(answer.workspace.slug, next ? new URL(next, where.origin) : {})))
      return
    }
    void setup(answer)
  }

  const verified = (answer: SessionData, method: Method): void => {
    if (left.current) return
    if (answer?.account) remember(method)
    enter(answer)
  }

  const linkUsed = async (asked?: string): Promise<void> => {
    const session = await env.auth.session()
    if (left.current) return
    const open = session.ok ? (session.data as SessionData) : null
    if (open && (asked === undefined || open.account?.email === asked)) return enter(open)
    toEmail(COPY.linkUsed)
  }

  const openLink = async (token: string): Promise<void> => {
    link.current = token
    refocus({ step: 'link', linkEmail: '', linkFailed: false, linkError: '', linkBusy: false })
    const result = await env.auth.openLink(token)
    if (left.current) return
    if (result.ok) return refocus({ linkEmail: (result.data as { email: string }).email })
    if (result.code === 'auth_code_invalid') return linkUsed()
    refocus({ linkFailed: true })
  }

  const submitLink = async (): Promise<void> => {
    if (current.current.linkBusy) return
    set({ linkBusy: true, linkError: '' })
    const result = await env.auth.verify({ token: link.current })
    if (left.current) return
    if (result.ok) return verified(result.data as SessionData, 'email')
    if (result.code === 'auth_code_invalid') return linkUsed(current.current.linkEmail)
    set({ linkBusy: false, linkError: UNREACHABLE })
  }

  useEffect(() => {
    left.current = false
    const where = env.location()
    const token = new URLSearchParams(where.hash.slice(1)).get('token')
    if (where.hash) env.replaceAddress(where.pathname + where.search)
    const waiting = () => !left.current && !looking.current && ['email', 'again'].includes(current.current.step) && !current.current.emailBusy
    const look = async (): Promise<void> => {
      if (!waiting()) return
      const session = await env.auth.session()
      if (waiting() && session.ok) enter(session.data as SessionData)
    }
    const shown = () => { if (document.visibilityState === 'visible') look() }
    if (token) {
      openLink(token)
      return () => { left.current = true }
    }
    look()
    secondLook.current = setTimeout(look, SECOND_LOOK_MS)
    document.addEventListener('visibilitychange', shown)
    return () => {
      left.current = true
      clearTimeout(secondLook.current)
      document.removeEventListener('visibilitychange', shown)
    }
  }, [])

  const check = async () => {
    const account = looking.current?.account ?? current.current.accountId
    if (!account || current.current.step === 'join' || document.visibilityState === 'hidden') return
    const lookup = looking.current ? { account } : null
    looking.current = lookup
    const session = await env.auth.session().catch((): AuthRefusal => ({ ok: false, status: 0, code: 'network' }))
    if (left.current || looking.current !== lookup || (!lookup && current.current.accountId !== account)) return
    if (!session.ok) {
      if (session.status === 401) return expired()
      if (lookup) set({ step: 'again' })
      return
    }
    const data = session.data as SessionData
    if (data?.account?.id !== account) return expired()
    if (lookup) {
      looking.current = null
      enter(data)
    }
  }

  useEffect(() => {
    const cameBack = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      if (!looking.current) set(FREE)
      void check()
    }
    addEventListener('pageshow', cameBack)
    document.addEventListener('visibilitychange', check)
    return () => {
      removeEventListener('pageshow', cameBack)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])

  const submitEmail = async (): Promise<void> => {
    if (current.current.emailBusy) return
    const value = current.current.email.trim()
    const problem = emailProblem(value)
    if (problem) return refocus({ emailError: problem })
    set({ emailError: '', emailBusy: true })
    const result = await env.auth.start(value, goalIn(env.location()))
    if (!result.ok) return refocus({ emailBusy: false, emailError: startMessage(result) })
    set({ emailBusy: false, address: value.toLowerCase() })
    refocus({ step: 'code', code: '', codeError: '', retryCode: false, status: '' })
    lockResend(RESEND_WAIT)
  }

  const submitCode = async (typed?: string): Promise<void> => {
    const s = current.current
    if (s.codeBusy || s.resending || (typed === undefined && s.codeError && !s.retryCode)) return
    const code = typed ?? codeDigits(s.code)
    if (code.length !== 6) return refocus({ codeError: COPY.codeShort })
    set({ codeBusy: true, status: '' })
    const result = await env.auth.verify({ email: s.address, code }, typed === undefined ? 'once' : undefined)
    if (result.ok) return verified(result.data as SessionData, 'email')
    refocus({ codeBusy: false, ...codeFailure(result) })
  }

  const changeCode = (value: string): void => {
    const code = codeDigits(value)
    set({ code, codeError: '', retryCode: false })
    if (code.length === 6) submitCode(code)
  }

  const resend = async (): Promise<void> => {
    const s = current.current
    if (s.resending || s.codeBusy || s.wait > 0) return
    set({ resending: true, retryCode: false, status: '' })
    const result = await env.auth.start(s.address, goalIn(env.location()))
    set({ resending: false })
    if (result.ok) {
      refocus({ codeError: '', code: '', status: COPY.resent })
      return lockResend(RESEND_WAIT)
    }
    set({ codeError: startMessage(result) })
    lockResend(result.code === 'auth_rate_limited' ? result.retryAfter || RESEND_WAIT : 0)
  }

  const submitWorkspace = async (): Promise<void> => {
    const s = current.current
    if (s.workspaceBusy) return
    const name = s.name.trim()
    if (!name) return refocus({ nameError: COPY.nameMissing, editing: false })
    const slug = s.slug.trim()
    if (s.editing && !slugShaped(slug)) return refocus({ slugError: COPY.slugShape })
    set({ workspaceBusy: true, nameError: '', slugError: '' })
    const result = await env.auth.workspace(s.editing ? { name, slug } : { name }, s.accountId)
    if (current.current.accountId !== s.accountId) return
    if (result.ok) return enter(result.data as SessionData)
    if (SLUG_REFUSALS.includes(result.code)) {
      const fallback = s.editing ? slug : slugFromName(name, s.accountEmail)
      return refocus({ workspaceBusy: false, editing: true, slug: result.suggestion || fallback, slugError: result.message || COPY.slugOther })
    }
    if (result.code === 'workspace_exists') {
      const session = await env.auth.session()
      if (current.current.accountId !== s.accountId) return
      if (session.ok) {
        const data = session.data as SessionData
        if (s.accountId && data?.account?.id !== s.accountId) return expired()
        return enter(data)
      }
      if (session.status === 401) return expired()
    }
    if (result.status === 401) return expired()
    const message = result.code === 'invalid_request' ? COPY.nameLong : UNREACHABLE
    refocus({ workspaceBusy: false, ...(s.editing ? { slugError: message } : { nameError: message }) })
  }

  const retry = (): void => {
    if (looking.current) return void check()
    const next = new URLSearchParams(env.location().search).get('next')
    env.leave('/login' + (next ? '?' + new URLSearchParams({ next }) : ''))
  }

  if (state.step === 'join') return { step: 'join', props: state.join!, openLink, verified }
  const screen: Omit<StepProps, 'join'> = {
    email: {
      signup, switchHref: (signup ? '/login' : '/signup') + search,
      lastMethod: signup ? null : lastMethod, onForget: () => { remember(null); refocus({}) },
      email: state.email, notice, product: productAt(env.location()), error: state.emailError, busy: state.emailBusy, focus: state.focus,
      onEmailChange: (email: string) => set({ email, emailError: '' }),
      onSubmit: submitEmail,
    },
    code: {
      email: state.address, code: state.code, error: state.codeError, retryCode: state.retryCode, status: state.status, busy: state.codeBusy,
      focus: state.focus, wait: state.wait, resending: state.resending,
      onCodeChange: changeCode, onSubmit: () => submitCode(), onResend: resend, onChangeEmail: () => toEmail(),
    },
    workspace: {
      email: state.accountEmail, onChangeEmail: env.auth.invitations ? changeAccount : undefined, notice: state.workspaceNotice,
      name: state.name, address: slugFromName(state.name, state.accountEmail), slug: state.slug, editing: state.editing,
      nameError: state.nameError, slugError: state.slugError, busy: state.workspaceBusy, focus: state.focus,
      onNameChange: (name: string) => set(s => ({ name, nameError: s.editing ? s.nameError : '' })),
      onSlugChange: (value: string) => set({ slug: cleanSlug(value), slugError: '' }),
      onSubmit: submitWorkspace,
    },
    link: {
      email: state.linkEmail, failed: state.linkFailed, error: state.linkError, busy: state.linkBusy, focus: state.focus,
      onSubmit: submitLink, onRetry: () => openLink(link.current), onChangeEmail: () => toEmail(),
    },
    again: { onRetry: retry },
    'still-in': state.accountId ? { retry: changeAccount, busy: !!state.signingOut } : { href: '/logout' },
  }
  return { step: state.step, props: screen[state.step], openLink, verified }
}
