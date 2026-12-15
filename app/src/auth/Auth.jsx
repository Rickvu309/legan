import { useEffect, useRef, useState } from 'react'
import { useRoute, navigate } from '../lib/router.js'
import { update, startFresh, getState } from '../lib/store.js'
import { LeganLogo } from '../design-system'
import './auth.css'

const G = <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M14,6.83L14.53,6.83C14.63,7.2 14.67,7.57 14.67,8C14.67,11.7 11.7,14.67 8,14.67C4.3,14.67 1.33,11.7 1.33,8C1.33,4.3 4.3,1.33 8,1.33C9.77,1.33 11.33,2.03 12.53,3.13L10.63,5.03C9.93,4.4 9.03,4 8,4C5.8,4 4,5.8 4,8C4,10.2 5.8,12 8,12C9.73,12 11.24,10.9 11.77,9.33L8,9.33L8,6.67L14,6.67Z" /></svg>

// Auth state lives here, not in the app store, so it resets with the page.
const A = { mode: 'login', email: '', code: null, old: [], expired: false, name: '', ws: '' }
const fmt = c => c.slice(0, 3) + ' ' + c.slice(3)
const slug = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '')
function newCode() { if (A.code) A.old.push(A.code); A.code = String(100000 + Math.floor(Math.random() * 900000)); A.expired = false }

const SCREEN = { '/login': 'login', '/signup': 'signup', '/auth/email': 'email', '/auth/check': 'check', '/auth/code': 'code', '/auth/signup-email': 'signupEmail', '/auth/workspace': 'workspace', '/auth/expired': 'expired', '/auth/invalid': 'invalid' }

function signIn({ fresh }) {
  if (fresh) startFresh({ name: A.name.trim(), workspace: A.ws.trim(), email: A.email })
  update(s => ({ session: { ...s.session, signedIn: true, newAccount: !!fresh } }))
  navigate(fresh ? '/issues' : '/issues')
}

export function Auth() {
  const { path } = useRoute()
  const screen = SCREEN[path] || 'login'
  const [, force] = useState(0)
  const rerender = () => force(n => n + 1)
  if (screen === 'login' || screen === 'email') A.mode = 'login'
  if (screen === 'signup' || screen === 'signupEmail') A.mode = 'signup'
  const done = () => A.mode === 'signup' ? navigate('/auth/workspace') : signIn({ fresh: false })
  const showMail = A.code && ['check', 'code', 'expired', 'invalid'].includes(screen)
  return (
    <div className="auth">
      <div className="auth-col" key={path}>
        <LeganLogo size={48} />
        <Screen screen={screen} done={done} rerender={rerender} />
      </div>
      {showMail && <DemoInbox screen={screen} done={done} rerender={rerender} />}
    </div>
  )
}

function Head({ title, sub }) {
  return <div className="auth-head"><h1>{title}</h1>{sub && <p className="auth-sub">{sub}</p>}</div>
}
function Back({ to, children }) {
  return <p className="auth-after"><a className="auth-link" href={'#' + to}>{children}</a></p>
}
function Busy({ children, busy, ...rest }) {
  return <button className="abtn primary" aria-busy={busy || undefined} {...rest}>{busy ? <span className="spin" /> : children}</button>
}
function GoogleButton({ then }) {
  const [busy, setBusy] = useState(false)
  return (
    <button className="abtn primary" aria-busy={busy || undefined} onClick={() => {
      setBusy(true)
      setTimeout(() => { A.email = A.email || 'quan@minhcorp.vn'; A.name = A.name || ''; then() }, 800)
    }}>
      {busy ? <><span className="spin" /><span>Connecting to Google</span></> : <>{G}<span>Continue with Google</span></>}
    </button>
  )
}

function EmailForm({ cta, back, backTo }) {
  const [value, setValue] = useState(A.email)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form className="auth-stack" noValidate onSubmit={e => {
      e.preventDefault()
      const v = value.trim()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return setErr(v ? 'Enter a valid email.' : 'Enter your email.')
      A.email = v; newCode(); setBusy(true)
      setTimeout(() => navigate('/auth/check'), 450)
    }}>
      <div className="auth-field">
        <input className={'ainput' + (err ? ' err' : '')} type="email" autoComplete="email" placeholder="Email address" aria-label="Email address"
          autoFocus value={value} aria-invalid={!!err} onChange={e => { setValue(e.target.value); setErr('') }} />
        {err && <p className="auth-help err">{err}</p>}
      </div>
      <Busy type="submit" busy={busy}>{cta}</Busy>
      <Back to={backTo}>{back}</Back>
    </form>
  )
}

function CodeForm({ invalid, done }) {
  const { query } = useRoute()
  const [value, setValue] = useState(invalid ? (query.v || '') : '')
  const [err, setErr] = useState(invalid ? 'Incorrect code. Use the latest one.' : '')
  const [busy, setBusy] = useState(false)
  const ref = useRef(null)
  useEffect(() => { const i = ref.current; i?.focus(); i?.setSelectionRange(i.value.length, i.value.length) }, [])
  useEffect(() => {
    const fill = e => { setValue(fmt(e.detail)); setErr('') }
    addEventListener('legan:fill-code', fill)
    return () => removeEventListener('legan:fill-code', fill)
  }, [])
  return (
    <form className="auth-stack" noValidate onSubmit={e => {
      e.preventDefault()
      const d = value.replace(/\D/g, '')
      if (d.length < 6) return setErr('Enter all 6 digits.')
      setBusy(true)
      setTimeout(() => {
        setBusy(false)
        if (d === A.code && !A.expired) return done()
        if (d === A.code || A.old.includes(d)) return navigate('/auth/expired')
        navigate('/auth/invalid?v=' + encodeURIComponent(fmt(d)))
        setErr('Incorrect code. Use the latest one.')
      }, 450)
    }}>
      <div className="auth-field" style={{ gap: 10 }}>
        <input ref={ref} className={'ainput' + (err ? ' err' : '')} inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" aria-label="Login code" maxLength={7}
          value={value} aria-invalid={!!err} onChange={e => { const d = e.target.value.replace(/\D/g, '').slice(0, 6); setValue(d.length > 3 ? fmt(d) : d); setErr('') }} />
        <p className={'auth-help' + (err ? ' err' : '')}>{err || `Sent to ${A.email}`}</p>
      </div>
      <Busy type="submit" busy={busy}>{invalid ? 'Try again' : 'Continue with code'}</Busy>
      {invalid
        ? <p className="auth-after"><button type="button" className="auth-link" onClick={() => { newCode(); navigate('/auth/check') }}>Send a new code</button></p>
        : A.mode === 'signup' ? <Back to="/signup">Back to sign up</Back> : <Back to="/login">Back to login</Back>}
    </form>
  )
}

function WorkspaceForm() {
  const [name, setName] = useState(A.name)
  const [ws, setWs] = useState(A.ws)
  const [err, setErr] = useState({})
  const [busy, setBusy] = useState(false)
  const fallback = slug((A.email.split('@')[1] || '').split('.')[0] || '') || 'your-workspace'
  return (
    <form className="auth-stack" noValidate onSubmit={e => {
      e.preventDefault()
      const missing = { name: !name.trim(), ws: !ws.trim() }
      if (missing.name || missing.ws) return setErr(missing)
      A.name = name; A.ws = ws; setBusy(true)
      setTimeout(() => signIn({ fresh: true }), 450)
    }}>
      <div className="auth-field"><label htmlFor="name">Your name</label>
        <input id="name" className={'ainput' + (err.name ? ' err' : '')} autoComplete="name" placeholder="Full name" autoFocus value={name} onChange={e => { setName(e.target.value); setErr({}) }} /></div>
      <div className="auth-field"><label htmlFor="ws">Workspace name</label>
        <input id="ws" className={'ainput' + (err.ws ? ' err' : '')} autoComplete="organization" placeholder="Company or practice" value={ws} onChange={e => { setWs(e.target.value); setErr({}) }} /></div>
      <p className="auth-help slug">legan.app/{slug(ws) || fallback}</p>
      <Busy type="submit" busy={busy} style={{ marginTop: 16 }}>Continue</Busy>
    </form>
  )
}

function Screen({ screen, done, rerender }) {
  switch (screen) {
    case 'email': return <><Head title="Log in with email" sub="We’ll send a link and a one-time code." /><EmailForm cta="Continue with email" back="Back to login" backTo="/login" /></>
    case 'signupEmail': return <><Head title="Create your account" sub="We’ll send a link and a one-time code." /><EmailForm cta="Continue with email" back="Back to sign up" backTo="/signup" /></>
    case 'check': return <><Head title="Check your email" sub={<>We sent a link and code to <b>{A.email}</b>.</>} />
      <div className="auth-stack"><a className="abtn secondary" href="#/auth/code">Enter code manually</a>
        <Back to={A.mode === 'signup' ? '/signup' : '/login'}>{A.mode === 'signup' ? 'Back to sign up' : 'Back to login'}</Back></div></>
    case 'code': return <><Head title="Enter your code" /><CodeForm done={done} /></>
    case 'invalid': return <><Head title="Enter your code" /><CodeForm invalid done={done} /></>
    case 'workspace': return <><Head title="Set up your workspace" /><WorkspaceForm /></>
    case 'expired': return <><Head title="Your code expired" sub={`Use the newest code for ${A.email}.`} />
      <div className="auth-stack"><button className="abtn primary" onClick={() => { newCode(); navigate('/auth/check'); rerender() }}>Send a new code</button>
        <Back to={A.mode === 'signup' ? '/auth/signup-email' : '/auth/email'}>Use a different email</Back></div></>
    case 'signup': return <><Head title="Create your Legan account" />
      <div className="auth-stack"><GoogleButton then={() => navigate('/auth/workspace')} />
        <a className="abtn secondary" href="#/auth/signup-email">Continue with email</a>
        <p className="auth-after">Already have an account? <a className="auth-link strong" href="#/login">Log in</a></p></div></>
    default: return <><Head title="Log in to Legan" />
      <div className="auth-stack"><GoogleButton then={() => signIn({ fresh: false })} />
        <a className="abtn secondary" href="#/auth/email">Continue with email</a>
        <p className="auth-after">Don’t have an account? <a className="auth-link strong" href="#/signup">Sign up</a></p></div></>
  }
}

// Demo-only helper: shows the code that the real product would email.
function DemoInbox({ screen, done, rerender }) {
  return (
    <div className="demo-mail" role="status" aria-live="polite">
      <div className="demo-from"><span>Demo inbox</span><span>{A.email}</span></div>
      <div className="demo-subj">Your Legan login code</div>
      <div className={'demo-otp' + (A.expired ? ' old' : '')}>{fmt(A.code)}</div>
      <div className="demo-row">
        <button className="demo-pill" onClick={() => A.expired ? navigate('/auth/expired') : done()}>{A.expired ? 'Link expired' : 'Open link'}</button>
        <button className="demo-pill" onClick={() => {
          if (!['code', 'invalid'].includes(screen)) navigate('/auth/code')
          setTimeout(() => dispatchEvent(new CustomEvent('legan:fill-code', { detail: A.code })), 30)
        }}>Use code</button>
        <button className="demo-pill" disabled={A.expired} onClick={() => { A.expired = true; rerender() }}>Expire code</button>
      </div>
    </div>
  )
}

export const authDemoState = A
export { getState }
