import { useEffect, useRef, useState } from 'react'
import { safeNext, slugFromName, slugShaped } from '../lib/address.js'
import { COPY, UNREACHABLE, cleanSlug, codeDigits, emailProblem, startMessage, verifyMessage } from './copy.js'

const SLUG_REFUSALS = ['slug_taken', 'slug_reserved', 'slug_invalid']
const RESEND_WAIT = 60

export function createAuthApi(fetchImpl = (...args) => globalThis.fetch(...args)) {
  return async function api(method, path, body) {
    const init = { method, headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' }
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    let response
    try {
      response = await fetchImpl(path, init)
    } catch {
      return { ok: false, status: 0, code: 'network' }
    }
    const data = response.status === 204 ? null : await response.json().catch(() => null)
    if (response.ok) return { ok: true, status: response.status, data }
    const retryAfter = Number(response.headers.get('retry-after')) || 0
    return { ok: false, status: response.status, code: data?.error?.code || 'unknown', retryAfter, message: data?.error?.message || '', suggestion: data?.error?.suggestion || null }
  }
}

const browser = {
  api: createAuthApi(),
  location: () => globalThis.location,
  replaceAddress: path => history.replaceState(null, '', path),
  leave: path => location.replace(path),
  now: () => Date.now(),
}

const START = {
  step: 'email', focus: 0,
  email: '', emailError: '', emailBusy: false,
  address: '', code: '', codeError: '', codeBusy: false, status: '', resending: false, wait: 0,
  accountEmail: '', name: '', slug: '', editing: false, nameError: '', slugError: '', workspaceBusy: false,
}

export function useLiveSignIn(env = browser) {
  const [state, setState] = useState(START)
  const current = useRef(state)
  current.current = state
  const unlockAt = useRef(0)
  const set = changes => setState(s => {
    const next = { ...s, ...(typeof changes === 'function' ? changes(s) : changes) }
    current.current = next
    return next
  })
  const refocus = changes => set(s => ({ ...changes, focus: s.focus + 1 }))

  const tick = () => set({ wait: Math.max(0, Math.ceil((unlockAt.current - env.now()) / 1000)) })
  const lockResend = seconds => {
    unlockAt.current = env.now() + seconds * 1000
    tick()
  }
  const counting = state.step === 'code' && state.wait > 0
  useEffect(() => {
    if (!counting) return
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [counting])

  const toEmail = (emailError = '') => refocus({ step: 'email', emailError, wait: 0 })

  const toWorkspace = email => refocus({
    step: 'workspace', accountEmail: email, name: '', slug: '', editing: false, nameError: '', slugError: '', wait: 0,
  })

  const enter = answer => {
    if (answer?.workspace?.slug) {
      const where = env.location()
      env.leave(safeNext(new URLSearchParams(where.search).get('next'), where.origin) ?? '/' + answer.workspace.slug)
      return
    }
    toWorkspace(answer?.account?.email || current.current.address)
  }

  const verifyLink = async (token, live = () => true) => {
    refocus({ step: 'link' })
    const result = await env.api('POST', '/api/auth/verify', { token })
    if (!live()) return
    if (result.ok) return enter(result.data)
    const session = await env.api('GET', '/api/auth/session')
    if (!live()) return
    if (session.ok) return enter(session.data)
    toEmail(result.code === 'auth_code_invalid' ? COPY.linkUsed : UNREACHABLE)
  }

  useEffect(() => {
    let live = true
    const where = env.location()
    const token = new URLSearchParams(where.hash.slice(1)).get('token')
    if (where.hash) env.replaceAddress(where.pathname + where.search)
    if (token) verifyLink(token, () => live)
    else env.api('GET', '/api/auth/session').then(session => {
      if (live && session.ok && current.current.step === 'email' && !current.current.emailBusy) enter(session.data)
    })
    return () => { live = false }
  }, [])

  const submitEmail = async () => {
    const value = current.current.email.trim()
    const problem = emailProblem(value)
    if (problem) return refocus({ emailError: problem })
    set({ emailError: '', emailBusy: true })
    const result = await env.api('POST', '/api/auth/start', { email: value })
    if (!result.ok) return refocus({ emailBusy: false, emailError: startMessage(result) })
    set({ emailBusy: false, address: value.toLowerCase() })
    refocus({ step: 'code', code: '', codeError: '', status: '' })
    lockResend(RESEND_WAIT)
  }

  const submitCode = async (code = codeDigits(current.current.code)) => {
    if (current.current.codeBusy) return
    if (code.length !== 6) return refocus({ codeError: COPY.codeShort })
    set({ codeBusy: true, status: '' })
    const result = await env.api('POST', '/api/auth/verify', { email: current.current.address, code })
    if (result.ok) {
      set({ codeBusy: false })
      return enter(result.data)
    }
    refocus({ codeBusy: false, codeError: verifyMessage(result) })
  }

  const changeCode = value => {
    const code = codeDigits(value)
    set({ code, codeError: '' })
    if (code.length === 6) submitCode(code)
  }

  const resend = async () => {
    const s = current.current
    if (s.resending || s.wait > 0) return
    set({ resending: true, status: '' })
    const result = await env.api('POST', '/api/auth/start', { email: s.address })
    set({ resending: false })
    if (result.ok) {
      refocus({ codeError: '', code: '', status: COPY.resent })
      return lockResend(RESEND_WAIT)
    }
    set({ codeError: startMessage(result) })
    lockResend(result.code === 'auth_rate_limited' ? result.retryAfter || RESEND_WAIT : 0)
  }

  const submitWorkspace = async () => {
    const s = current.current
    const name = s.name.trim()
    if (!name) return refocus({ nameError: COPY.nameMissing, editing: false })
    const slug = s.slug.trim()
    if (s.editing && !slugShaped(slug)) return refocus({ slugError: COPY.slugShape })
    set({ workspaceBusy: true, nameError: '', slugError: '' })
    const result = await env.api('POST', '/api/auth/workspace', s.editing ? { name, slug } : { name })
    set({ workspaceBusy: false })
    if (result.ok) return enter(result.data)
    if (SLUG_REFUSALS.includes(result.code)) {
      const fallback = s.editing ? slug : slugFromName(name, s.accountEmail)
      return refocus({ editing: true, slug: result.suggestion || fallback, slugError: result.message || COPY.slugOther })
    }
    if (result.code === 'workspace_exists') {
      const session = await env.api('GET', '/api/auth/session')
      if (session.ok) return enter(session.data)
    }
    if (result.status === 401) return toEmail(COPY.sessionExpired)
    const message = result.code === 'invalid_request' ? COPY.nameLong : UNREACHABLE
    refocus(s.editing ? { slugError: message } : { nameError: message })
  }

  const screen = {
    email: {
      email: state.email, error: state.emailError, busy: state.emailBusy, focus: state.focus,
      onEmailChange: email => set({ email, emailError: '' }),
      onSubmit: submitEmail,
    },
    code: {
      email: state.address, code: state.code, error: state.codeError, status: state.status, busy: state.codeBusy,
      focus: state.focus, wait: state.wait, resending: state.resending,
      onCodeChange: changeCode, onSubmit: () => submitCode(), onResend: resend, onChangeEmail: () => toEmail(),
    },
    workspace: {
      name: state.name, address: slugFromName(state.name, state.accountEmail), slug: state.slug, editing: state.editing,
      nameError: state.nameError, slugError: state.slugError, busy: state.workspaceBusy, focus: state.focus,
      onNameChange: name => set(s => ({ name, nameError: s.editing ? s.nameError : '' })),
      onSlugChange: value => set({ slug: cleanSlug(value), slugError: '' }),
      onSubmit: submitWorkspace,
    },
    link: { focus: state.focus },
  }
  return { step: state.step, props: screen[state.step], verifyLink, enter }
}
