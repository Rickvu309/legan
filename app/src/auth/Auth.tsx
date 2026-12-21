import { useState, useSyncExternalStore } from 'react'
import { useRoute } from '../lib/router.ts'
import { startFresh, update, useStore } from '../lib/store.ts'
import { Button, Inline, Stack, Text } from '../design-system/signin.ts'
import { AuthFlow } from './AuthFlow.tsx'
import { createDemoBackend } from './demo.ts'
import { useLiveSignIn } from './live.ts'
import type { CodeProps, SignInEnv, SignInFlow } from './live.ts'

const GOOGLE_WAIT = 800
const GOOGLE_EMAIL = 'tuan@kestrel.example'

const demo = createDemoBackend()

export const resetAuth = () => demo.reset()

const nameFrom = (email: string | null): string => {
  const local = String(email).split('@')[0] || 'Me'
  return local.charAt(0).toUpperCase() + local.slice(1)
}

function finish() {
  const { account, workspace, newAccount } = demo.state
  if (newAccount && workspace) startFresh({ name: nameFrom(account), workspace: workspace.name, email: account })
  demo.reset()
  update(s => ({ session: { ...s.session, signedIn: true, newAccount } }))
}

const env: SignInEnv = {
  auth: demo.auth,
  location: () => ({ pathname: '/login', search: '', hash: '', origin: location.origin }),
  replaceAddress: () => {},
  leave: finish,
  now: () => Date.now(),
}

const spaced = (code: string): string => code.slice(0, 3) + ' ' + code.slice(3)

function GoogleButton({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button size="lg" loading={busy} onClick={() => {
      setBusy(true)
      setTimeout(onDone, GOOGLE_WAIT)
    }}>{busy ? 'Connecting to Google…' : 'Continue with Google'}</Button>
  )
}

function DemoInbox({ flow }: { flow: SignInFlow }) {
  const inbox = useSyncExternalStore(demo.subscribe, () => demo.state)
  const code = inbox.code
  if (!code) return null
  return (
    <section className="auth-inbox" aria-label="Demo inbox">
      <Stack gap={2}>
        <Inline justify="between" gap={2}>
          <Text size="xs" tone="muted">Demo inbox</Text>
          <Text size="xs" tone="muted" truncate>{inbox.email}</Text>
        </Inline>
        <Text size="sm" tone="heading">Your Legan login code</Text>
        <Text className={'auth-inbox-code' + (inbox.expired ? ' is-used' : '')}>{spaced(code)}</Text>
        <Inline gap={1.5} wrap>
          <Button size="sm" onClick={() => flow.verifyLink('demo-' + inbox.token)}>Open link</Button>
          <Button size="sm" onClick={() => (flow.props as Partial<CodeProps>).onCodeChange?.(code)}>Use code</Button>
          <Button size="sm" disabled={inbox.expired} onClick={demo.expire}>Expire code</Button>
        </Inline>
      </Stack>
    </section>
  )
}

function DemoFlow({ newAccount }: { newAccount: boolean }) {
  useState(() => demo.startAs({ newAccount }))
  const flow = useLiveSignIn(env)
  const google = useStore(s => s.settings?.security?.google)
  const extra = google && <GoogleButton onDone={() => flow.enter(demo.google(GOOGLE_EMAIL))} />
  const props = flow.step === 'email' ? { ...flow.props, extra } : flow.props
  return <AuthFlow step={flow.step} props={props} aside={flow.step === 'code' && <DemoInbox flow={flow} />} />
}

export function Auth() {
  const { path } = useRoute()
  const newAccount = path === '/signup'
  return <DemoFlow key={newAccount ? 'signup' : 'login'} newAccount={newAccount} />
}
