import { Fragment, useEffect, useRef } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { AgainProps, CodeProps, EmailProps, LinkProps, Step, StillInProps, WorkspaceProps } from './live.ts'
import { Button, Field, Inline, Input, LeganLogo, PrefixInput, Spinner, Stack, Text } from '../design-system/signin.ts'
import { COPY, UNREACHABLE } from './copy.ts'
import { shownHost } from '../lib/mode.ts'
import './auth.css'

function useFocus(focus: number | undefined, select?: boolean) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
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

type AuthPageProps = { step: Step; home?: string | undefined; legal?: boolean | undefined; aside?: ReactNode; children: ReactNode }

export function AuthPage({ step, home, legal, aside, children }: AuthPageProps) {
  const logo = <LeganLogo size={48} />
  return (
    <div className="auth">
      <div className="auth-field" aria-hidden="true">
        <div className="auth-ring" />
        <p className="auth-tagline"><span>Leave the legwork</span> <span>to Legan.</span></p>
        <div className="auth-sea">
          <svg viewBox="0 0 1000 130" preserveAspectRatio="none" focusable="false"><path d="M0 130V102C70 92 128 62 205 34 270 11 330 2 392 4c86 3 160 34 250 62 70 22 128 34 206 35 52 1 104 1 152 1v28z" /></svg>
        </div>
        <span className="auth-lockup"><LeganLogo size={32} />Legan</span>
      </div>
      <main className="auth-main">
        <div className="auth-col" key={step} data-step={step}>
          {home ? <a className="auth-home" href={home} aria-label="Legan home">{logo}</a> : logo}
          {children}
          {legal && <LegalLinks />}
        </div>
      </main>
      {aside}
    </div>
  )
}

function Head({ title, lead, focus }: { title: ReactNode; lead?: ReactNode; focus?: number }) {
  const ref = useFocus(focus)
  return (
    <Stack gap={2} className="auth-head">
      <Text as="h1" size="xl" weight="semibold" tone="heading" tabIndex={-1} ref={focus === undefined ? undefined : ref}>{title}</Text>
      {lead && <Text as="p" size="md" tone="muted" className="auth-lead">{lead}</Text>}
    </Stack>
  )
}

export function EmailStep({ email = '', notice = '', product, error = '', busy = false, focus = 0, onEmailChange, onSubmit, extra }: EmailProps) {
  const ref = useFocus(focus)
  return (
    <>
      <Head title={COPY.emailTitle} lead={notice || (product && COPY.emailLead(product))} />
      <Stack as="form" gap={3} fullWidth noValidate onSubmit={submitWith(busy, onSubmit)}>
        <Field error={error} description={COPY.emailHint}>
          <Input size="lg" ref={ref} id="email" name="email" type="email" autoComplete="email" inputMode="email"
            autoCapitalize="off" spellCheck={false} placeholder="Enter your email address" aria-label="Email address"
            value={email} onChange={e => onEmailChange(e.target.value)} />
        </Field>
        <Button kind="primary" size="lg" type="submit" loading={busy}>{busy ? 'Sending code…' : 'Continue with email'}</Button>
        {extra}
      </Stack>
    </>
  )
}

export function CodeStep({
  email, code = '', error = '', status = '', busy = false, focus = 0, wait = 0, resending = false,
  onCodeChange, onSubmit, onResend, onChangeEmail,
}: CodeProps) {
  const ref = useFocus(focus, true)
  const resendLabel = resending ? 'Sending…' : wait > 0 ? `Resend code in ${wait}s` : 'Resend code'
  return (
    <>
      <Head title="Check your email" lead={<>We sent a code to <b className="auth-address">{email}</b>. Enter it below, or open the link in that email.</>} />
      <Stack as="form" gap={3} fullWidth noValidate onSubmit={submitWith(busy, onSubmit)}>
        <Field error={error} description={COPY.codeHint}>
          <Input size="lg" ref={ref} id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
            pattern="[0-9]*" maxLength={12} placeholder="Enter code" aria-label="Sign-in code" className="auth-code"
            readOnly={busy} value={code} onChange={e => onCodeChange(e.target.value)} />
        </Field>
        <Button kind="primary" size="lg" type="submit" loading={busy}>{busy ? 'Checking…' : 'Continue'}</Button>
      </Stack>
      <Stack gap={2} align="center" fullWidth>
        <Inline gap={1} justify="center" wrap>
          <Button kind="ghost" id="resend" onClick={onResend} disabled={wait > 0} loading={resending}>{resendLabel}</Button>
          <Button kind="ghost" id="change-email" onClick={onChangeEmail}>Use a different email</Button>
        </Inline>
        <Text as="p" size="xs" tone="muted" role="status" id="code-status" className="auth-status">{status}</Text>
      </Stack>
    </>
  )
}

export function WorkspaceStep({
  name = '', address, slug = '', editing = false, nameError = '', slugError = '', busy = false, focus = 0,
  onNameChange, onSlugChange, onSubmit,
}: WorkspaceProps) {
  const ref = useFocus(focus, editing)
  return (
    <>
      <Head title="Create your workspace" lead="Your projects, documents and drafts live here." />
      <Stack as="form" gap={4} fullWidth noValidate onSubmit={submitWith(busy, onSubmit)}>
        <Field label="Workspace name" error={nameError} description={editing ? undefined : `${shownHost()}/${address}`}>
          <Input size="lg" ref={editing ? undefined : ref} id="workspace-name" name="workspace" autoComplete="organization"
            maxLength={64} placeholder="Company or practice" value={name} onChange={e => onNameChange(e.target.value)} />
        </Field>
        {editing && (
          <Field label="Workspace address" error={slugError} description={COPY.slugHint}>
            <PrefixInput size="lg" ref={ref} id="workspace-slug" name="slug" prefix={`${shownHost()}/`} autoComplete="off"
              autoCapitalize="off" spellCheck={false} maxLength={32} value={slug} onChange={value => onSlugChange(value)} />
          </Field>
        )}
        <Button kind="primary" size="lg" type="submit" loading={busy}>{busy ? 'Creating…' : 'Create workspace'}</Button>
      </Stack>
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

export function StillInStep({ href }: StillInProps) {
  useEffect(() => { document.title = COPY.stillInPage }, [])
  return (
    <>
      <Head title={COPY.stillInTitle} lead={COPY.stillInLead} />
      <Stack gap={3} fullWidth>
        <Button kind="primary" size="lg" href={href} referrerPolicy="origin">Try again</Button>
      </Stack>
    </>
  )
}
