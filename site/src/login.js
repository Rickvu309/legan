import { api, busy, show, UNREACHABLE } from '/auth.js'

const $ = id => document.getElementById(id)
const emailForm = $('email-form')
const emailInput = $('email')
const emailError = $('email-error')
const emailSubmit = $('email-submit')
const codeForm = $('code-form')
const codeInput = $('code')
const codeError = $('code-error')
const codeSubmit = $('code-submit')
const codeStatus = $('code-status')
const resend = $('resend')

let address = ''
let unlockAt = 0
let timer = 0

const seconds = n => (n === 1 ? '1 second' : `${n} seconds`)

function startMessage(result) {
  if (result.code === 'auth_rate_limited') return `Too many codes were sent to this address. Try again in ${seconds(result.retryAfter || 60)}.`
  if (result.code === 'mail_failed') return 'We couldn’t send the email. Try again in a minute.'
  if (result.code === 'invalid_request') return 'Enter a valid email address, like name@example.com.'
  return UNREACHABLE
}

function verifyMessage(result) {
  if (result.code === 'auth_code_invalid') return 'That code is wrong or has expired. Check the newest email, or resend the code.'
  if (result.code === 'auth_too_many_tries') return 'Too many wrong codes. Resend the code to get a new one.'
  if (result.code === 'invalid_request') return 'Enter the 6-digit code from the email.'
  return UNREACHABLE
}

function setError(element, input, message) {
  element.textContent = message
  if (input) input.setAttribute('aria-invalid', String(Boolean(message)))
}

function lockResend(wait) {
  unlockAt = Date.now() + wait * 1000
  clearInterval(timer)
  tick()
  timer = setInterval(tick, 1000)
}

function tick() {
  const left = Math.ceil((unlockAt - Date.now()) / 1000)
  if (resend.getAttribute('aria-busy') === 'true') return
  if (left > 0) {
    resend.disabled = true
    resend.textContent = `Resend code in ${left}s`
    return
  }
  clearInterval(timer)
  resend.disabled = false
  resend.textContent = 'Resend code'
}

function toCodeStep() {
  $('sent-to').textContent = address
  codeInput.value = ''
  setError(codeError, codeInput, '')
  codeStatus.textContent = ''
  show('code')
  lockResend(60)
  codeInput.focus()
}

function toEmailStep(message = '') {
  clearInterval(timer)
  show('email')
  setError(emailError, emailInput, message)
  emailInput.focus()
}

async function signedIn() {
  location.replace('/app')
}

emailForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (emailSubmit.disabled) return
  const value = emailInput.value.trim()
  if (!value || !emailInput.checkValidity()) {
    setError(emailError, emailInput, value ? 'Enter a valid email address, like name@example.com.' : 'Enter your email address.')
    emailInput.focus()
    return
  }
  setError(emailError, emailInput, '')
  busy(emailSubmit, true)
  const result = await api('POST', '/api/auth/start', { email: value })
  busy(emailSubmit, false)
  if (!result.ok) {
    setError(emailError, emailInput, startMessage(result))
    emailInput.focus()
    return
  }
  address = value.toLowerCase()
  toCodeStep()
})

function digits() {
  return codeInput.value.replace(/\D/g, '').slice(0, 6)
}

codeInput.addEventListener('input', () => {
  const clean = digits()
  if (codeInput.value !== clean) codeInput.value = clean
  if (codeError.textContent) setError(codeError, codeInput, '')
  if (clean.length === 6) codeForm.requestSubmit()
})

codeForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (codeSubmit.disabled) return
  const code = digits()
  if (code.length !== 6) {
    setError(codeError, codeInput, 'Enter the 6-digit code from the email.')
    codeInput.focus()
    return
  }
  busy(codeSubmit, true)
  codeInput.readOnly = true
  const result = await api('POST', '/api/auth/verify', { email: address, code })
  if (result.ok) return signedIn()
  busy(codeSubmit, false)
  codeInput.readOnly = false
  setError(codeError, codeInput, verifyMessage(result))
  codeInput.select()
  codeInput.focus()
})

resend.addEventListener('click', async () => {
  if (resend.disabled) return
  busy(resend, true)
  codeStatus.textContent = ''
  const result = await api('POST', '/api/auth/start', { email: address })
  busy(resend, false)
  if (result.ok) {
    setError(codeError, codeInput, '')
    codeStatus.textContent = 'We sent a new code. Codes from earlier emails no longer work.'
    codeInput.value = ''
    codeInput.focus()
    lockResend(60)
    return
  }
  setError(codeError, codeInput, startMessage(result))
  lockResend(result.code === 'auth_rate_limited' ? result.retryAfter || 60 : 0)
})

$('change-email').addEventListener('click', () => toEmailStep())

async function boot() {
  const token = new URLSearchParams(location.hash.slice(1)).get('token')
  if (location.hash) history.replaceState(null, '', location.pathname + location.search)
  if (token) {
    show('link')
    const result = await api('POST', '/api/auth/verify', { token })
    if (result.ok) return signedIn()
    if ((await api('GET', '/api/auth/session')).ok) return signedIn()
    toEmailStep(result.code === 'auth_code_invalid' ? 'That sign-in link is used or has expired. Enter your email to get a new one.' : UNREACHABLE)
    return
  }
  const session = await api('GET', '/api/auth/session')
  if (session.ok) return signedIn()
}

boot()
