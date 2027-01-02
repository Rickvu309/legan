import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { AgainProps, CodeProps, EmailProps, LinkProps, Step, StillInProps, WorkspaceProps } from './live.ts'
import { Button, Field, Inline, Input, LeganLogo, PrefixInput, Spinner, Stack, Text } from '../design-system/signin.ts'
import { COPY, UNREACHABLE } from './copy.ts'
import { resendLabel } from '../lib/mailCode/index.ts'
import { DOCS_ORIGIN } from '../lib/docs/docs.ts'
import { shownHost } from '../lib/mode.ts'
import { SignedInAs } from './join/Join.tsx'
import { Horizon } from './Horizon.tsx'
import './auth.css'

function useFocus(focus: number | undefined, select?: boolean) {
  const ref = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    node.focus()
    if (select && node.value) node.select()
  }, [focus, select])
  return ref
}

const submitWith = (busy: boolean, onSubmit: () => void) => (event: FormEvent) => {
  event.preventDefault()
  if (!busy) onSubmit()
}

function LegalLinks() {
  return (
    <Inline justify="center" gap={1}>
      <Button kind="ghost" size="sm" href="https://legan.app/privacy" target="_blank" rel="noreferrer" aria-label="Privacy, opens in a new tab">Privacy</Button>
      <Button kind="ghost" size="sm" href="https://legan.app/terms" target="_blank" rel="noreferrer" aria-label="Terms, opens in a new tab">Terms</Button>
    </Inline>
  )
}

type AuthPageProps = {
  step: Step
  home?: string | undefined
  legal?: boolean | undefined
  forget?: (() => void) | undefined
  aside?: ReactNode
  children: ReactNode
}

function Help({ step, forget }: Pick<AuthPageProps, 'step' | 'forget'>) {
  const id = useId()
  if (step !== 'code' && !forget) return null
  return (
    <>
      <Button kind="ghost" size="sm" popoverTarget={id}>Help</Button>
      <div id={id} popover="auto" className="auth-help">
        <Text as="p" size="md">{step === 'code' ? COPY.codeHelp : COPY.remembers}</Text>
        {forget && <Button kind="ghost" popoverTarget={id} popoverTargetAction="hide" onClick={forget}>Forget last sign-in method</Button>}
      </div>
    </>
  )
}

export function AuthPage({ step, home, legal, aside, children, forget }: AuthPageProps) {
  const logo = <LeganLogo size={60} color="currentColor" />
  return (
    <div className="auth">
      <main className="auth-main">
        <div className="auth-col" data-step={step}>
          {home ? <a className="auth-home" href={home} aria-label="Legan home">{logo}</a> : logo}
          <div className="auth-content" key={step}>{children}</div>
        </div>
      </main>
      {aside}
      <footer className="auth-links">
        <Help step={step} forget={forget} />
        {legal && <LegalLinks />}
      </footer>
      <Horizon />
    </div>
  )
}

function Head({ title, lead, focus }: { title: ReactNode; lead?: ReactNode; focus?: number }) {
  const ref = useFocus(focus)
  return (
    <Stack gap={2} className="auth-head">
      <Text as="h1" variant="title" tone="heading" tabIndex={-1} ref={focus === undefined ? undefined : ref}>{title}</Text>
      {lead && <Text as="p" size="md" tone="muted" className="auth-lead">{lead}</Text>}
    </Stack>
  )
}

function MethodButton({ label, recent, busy, onClick }: { label: string; recent: boolean; busy: boolean; onClick?: () => void }) {
  const id = onClick ? 'continue-google' : 'continue-email'
  const loading = busy && !onClick
  const action = loading ? 'Sending…' : label
  return (
    <div className="auth-method">
      <Button id={id} kind={onClick ? 'secondary' : 'primary'} size="lg" type={onClick ? 'button' : 'submit'} disabled={busy}
        loading={loading} aria-label={action} aria-describedby={recent ? id + '-last' : undefined} onClick={onClick}>{action}</Button>
      {recent && <label className="auth-last" htmlFor={id} id={id + '-last'}>Last used</label>}
    </div>
  )
}

const Lead = ({ name, docs }: NonNullable<EmailProps['product']>) => (
  <><span id="email-lead">{COPY.emailLead(name)}</span> <a href={DOCS_ORIGIN + docs} target="_blank" rel="noreferrer" aria-label={`${COPY.aboutLink} about ${name}, opens in a new tab`}>{COPY.aboutLink}</a></>
)

export function EmailStep({
  email = '', notice = '', product, error = '', busy = false, focus = 0, signup = false, switchHref = '/signup',
  lastMethod, onEmailChange, onSubmit, onGoogle,
}: EmailProps) {
  const ref = useFocus(focus)
  const emailLabel = signup ? 'Sign up with email' : 'Continue with email'
  const recent = !signup && !busy && onGoogle && lastMethod
  return (
    <>
      <Head title={signup ? COPY.signupTitle : COPY.emailTitle} lead={notice ? <span id="email-lead">{notice}</span> : product && <Lead {...product} />} />
      <Stack as="form" gap={4} fullWidth noValidate onSubmit={submitWith(busy, onSubmit)}>
        <Field error={error}>
          <Input size="lg" pill ref={ref} id="email" name="email" type="email" autoComplete="email" inputMode="email"
            autoCapitalize="off" spellCheck={false} placeholder="Email address" aria-label="Email address"
            aria-describedby={notice || product ? 'email-lead' : undefined} readOnly={busy}
            value={email} onChange={e => onEmailChange(e.target.value)} />
        </Field>
        <MethodButton label={emailLabel} busy={busy} recent={recent === 'email'} />
        {onGoogle && <MethodButton label={signup ? 'Sign up with Google' : 'Continue with Google'} busy={busy} recent={recent === 'google'} onClick={onGoogle} />}
      </Stack>
      <div className="auth-switch">
        {signup ? 'Already have an account?' : 'New to Legan?'}
        <a href={switchHref}>{signup ? 'Log in' : 'Sign up'}</a>
      </div>
    </>
  )
}

function Address({ email }: { email: string }) {
  const at = email.lastIndexOf('@')
  return (
    <bdi className="auth-address" dir="ltr" title={email}>
      <span>{email.slice(0, at)}</span>@<span dir="rtl"><bdi dir="ltr">{email.slice(at + 1)}</bdi></span>
    </bdi>
  )
}

export function CodeStep({
  email = '', code = '', error = '', retryCode = false, status = '', busy = false, focus = 0, wait = 0, resending = false,
  onCodeChange, onSubmit, onResend, onChangeEmail,
}: CodeProps) {
  const ref = useFocus(focus, true)
  const [cursor, setCursor] = useState(0)
  const locked = busy || resending
  const resends = resending ? 'Sending…' : resendLabel(wait)
  return (
    <>
      <Head title="Check your email" />
      <div className="auth-edit">
        <Address email={email} />
        <span id="code-address" hidden>Email address: {email}</span>
        <Button kind="ghost" id="change-email" aria-label="Change email" disabled={locked} onClick={onChangeEmail}>Change</Button>
      </div>
      <Stack as="form" gap={3} fullWidth noValidate onSubmit={submitWith(locked, onSubmit)}>
        <div className="auth-code">
          <Input bare ref={ref} id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
            pattern="[0-9]*" aria-label="Sign-in code" aria-invalid={!!error} aria-describedby={(error ? 'code-error' : 'code-status') + ' code-address'}
            readOnly={locked} value={code} onChange={e => onCodeChange(e.target.value)}
            onSelect={e => setCursor(e.currentTarget.selectionStart ?? 0)}
            onClick={e => {
              const input = e.currentTarget
              const slot = Math.floor(e.nativeEvent.offsetX * 6 / input.clientWidth)
              if (slot < code.length) input.setSelectionRange(slot, slot + 1)
              else input.setSelectionRange(code.length, code.length)
            }}
            onPaste={e => {
              const digits = e.clipboardData.getData('text').replace(/[^0-9]/g, '')
              if (locked || digits.length !== 6) return
              e.preventDefault()
              onCodeChange(digits)
            }} />
          {[0, 1, 2, 3, 4, 5].map(i => (
            <span key={i} aria-hidden="true" className={i === Math.min(cursor, code.length, 5) ? 'current' : ''}>{code[i]}</span>
          ))}
        </div>
        {error && <Text as="p" size="sm" tone="error" role="alert" id="code-error">{error}</Text>}
        {code.length === 6 && (!error || retryCode) && <Button kind="primary" size="lg" type="submit" loading={busy}>{busy ? 'Checking…' : 'Continue'}</Button>}
        <Button kind="ghost" id="resend" onClick={onResend} disabled={busy || wait > 0} loading={resending}>{resends}</Button>
        <Text as="p" size="xs" tone="muted" role="status" id="code-status">{status}</Text>
      </Stack>
    </>
  )
}

export function WorkspaceStep({
  name = '', address, slug = '', editing = false, nameError = '', slugError = '', busy = false, focus = 0,
  onNameChange, onSlugChange, onSubmit, email, onChangeEmail, notice,
}: WorkspaceProps) {
  const ref = useFocus(focus, editing)
  return (
    <>
      {notice && <Text role="alert" tone="error">{notice}</Text>}
      <Head title="Name your workspace" />
      <Stack as="form" gap={4} fullWidth noValidate onSubmit={submitWith(busy, onSubmit)}>
        <Field error={nameError} description={editing || !name.trim() ? undefined : `${shownHost()}/${address}`}>
          <Input size="lg" pill aria-label="Workspace name" readOnly={busy} ref={editing ? undefined : ref} id="workspace-name" name="workspace" autoComplete="organization"
            maxLength={64} placeholder="Your name or company" value={name} onChange={e => onNameChange(e.target.value)} />
        </Field>
        {editing && (
          <Field label="Workspace address" error={slugError} description={COPY.slugHint}>
            <PrefixInput size="lg" readOnly={busy} ref={ref} id="workspace-slug" name="slug" prefix={`${shownHost()}/`} autoComplete="off"
              autoCapitalize="off" spellCheck={false} maxLength={32} value={slug} onChange={value => onSlugChange(value)} />
          </Field>
        )}
        <Button kind="primary" size="lg" type="submit" loading={busy}>{busy ? 'Creating…' : 'Create workspace'}</Button>
      </Stack>
      {onChangeEmail && <SignedInAs email={email ?? ''} busy={busy} onChangeEmail={onChangeEmail} />}
    </>
  )
}

const breakable = (email: string) => email.split(/(?<=\.)|(?=[@+])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)

export function LinkStep({ email = '', failed = false, error = '', busy = false, focus = 0, onSubmit, onRetry, onChangeEmail }: LinkProps) {
  const logIn = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (error) logIn.current?.focus() }, [error])
  const change = <Button kind="ghost" size="lg" disabled={busy} onClick={onChangeEmail}>Use another email</Button>
  if (failed) {
    return (
      <>
        <Head key="failed" title={COPY.linkFailed} lead={UNREACHABLE} focus={focus} />
        <Stack gap={3} fullWidth>
          <Button kind="primary" size="lg" onClick={onRetry}>Try again</Button>
          {change}
        </Stack>
      </>
    )
  }
  if (!email) {
    return (
      <>
        <Head key="checking" title={COPY.linkChecking} focus={focus} />
        <span aria-hidden="true"><Spinner /></span>
      </>
    )
  }
  return (
    <>
      <Head key="question" title={<>{COPY.linkQuestion}<br /><bdi id="link-email">{breakable(email)}</bdi>?</>} lead={COPY.linkLead} focus={focus} />
      <Stack gap={3} fullWidth>
        <Button ref={logIn} id="link-log-in" kind="primary" size="lg" loading={busy} onClick={onSubmit}>{busy ? 'Logging in…' : 'Log in'}</Button>
        {error && <Text as="p" size="sm" tone="error" role="alert" className="auth-refused">{error}</Text>}
        {change}
      </Stack>
    </>
  )
}

export function AgainStep({ onRetry }: AgainProps) {
  return (
    <>
      <Head title={COPY.againTitle} lead={COPY.againLead} />
      <Stack gap={3} fullWidth>
        <Button kind="primary" size="lg" onClick={onRetry}>Try again</Button>
      </Stack>
    </>
  )
}

export function StillInStep(props: StillInProps) {
  useEffect(() => { document.title = COPY.stillInPage }, [])
  if ('busy' in props && props.busy) return <Head title="Logging out…" />
  return (
    <>
      <Head title={COPY.stillInTitle} lead={COPY.stillInLead} />
      <Stack gap={3} fullWidth>
        {'retry' in props
          ? <Button kind="primary" size="lg" onClick={props.retry}>Try again</Button>
          : <Button kind="primary" size="lg" href={props.href} referrerPolicy="origin">Try again</Button>}
      </Stack>
    </>
  )
}
