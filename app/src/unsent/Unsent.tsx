import { useEffect, useId, useState } from 'react'
import { Button, DesignSystemProvider, Inline, LeganLogo, SettingsCard, Spinner, Stack, Text } from '../design-system/signin.ts'
import { docsUrl } from '../lib/docs/docs.ts'
import { createAuthApi } from '../lib/remote/auth.ts'
import { textLeft } from '../lib/remote/leftText.ts'
import { nameOf, type LeftText } from './names.ts'
import { shownAfter, type Answer, type Shown } from './shown.ts'
import './unsent.css'

export type UnsentEnv = {
  session: () => Promise<Answer>
  left: (account: string) => LeftText[]
  copy: (text: string) => Promise<void>
  signIn: () => string
  again: () => boolean
  host: () => string
}

const browser: UnsentEnv = {
  session: createAuthApi().session,
  left: account => textLeft(localStorage, account),
  copy: text => navigator.clipboard.writeText(text),
  signIn: () => document.querySelector<HTMLMetaElement>('meta[name="legan-sign-in-at"]')?.content ?? '/login',
  again: () => new URLSearchParams(location.search).has('again'),
  host: () => location.host,
}

function useLeft(env: UnsentEnv) {
  const [shown, setShown] = useState<Shown>({ state: 'checking' })
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let last = 0
    const ask = () => {
      const now = ++last
      void env.session().then(answer => { if (now === last) setShown(before => shownAfter(before, answer, env.left)) })
    }
    const seen = () => { if (document.visibilityState === 'visible') ask() }
    ask()
    document.addEventListener('visibilitychange', seen)
    window.addEventListener('pageshow', seen)
    return () => {
      last = -1
      document.removeEventListener('visibilitychange', seen)
      window.removeEventListener('pageshow', seen)
    }
  }, [env, tries])
  return { shown, retry: () => { setShown({ state: 'checking' }); setTries(n => n + 1) } }
}

export function Unsent({ env = browser }: { env?: UnsentEnv }) {
  const { shown, retry } = useLeft(env)
  const isAgain = shown.state === 'signed-out' && env.again()
  return (
    <DesignSystemProvider>
      <main className="unsent" data-state={shown.state}>
        <div className="unsent-col">
          <LeganLogo size={48} />
          <Stack gap={2} className="unsent-head" align="center">
            <h1>Text left here</h1>
            {shown.state === 'signed-in' && <Text as="p" size="md" weight="regular" tone="muted">{shown.left.length ? `You typed this at ${env.host()} and it wasn’t sent. Copy what you still need.` : `Nothing you typed at ${env.host()} is waiting in this browser.`}</Text>}
            {shown.state === 'signed-out' && <Text as="p" role={isAgain ? 'alert' : undefined} size="md" weight="regular" tone="muted">{isAgain ? 'We couldn’t log you in. Text you typed here is still in this browser.' : 'Log in to see text you typed here that wasn’t sent.'}</Text>}
          </Stack>
          {shown.state === 'checking' && (
            <Inline gap={2} role="status">
              <span aria-hidden="true"><Spinner /></span>
              <Text size="md" weight="regular" tone="muted">Checking your session…</Text>
            </Inline>
          )}
          {shown.state === 'signed-out' && <Button kind="primary" size="lg" href={env.signIn()}>{isAgain ? 'Try again' : 'Log in'}</Button>}
          {shown.state === 'failed' && (
            <Stack gap={4} align="center">
              <Text as="p" role="alert" size="md" weight="regular" tone="muted">We couldn’t load your text. It’s still in this browser.</Text>
              <Button kind="primary" size="lg" onClick={retry}>Try again</Button>
            </Stack>
          )}
          {shown.state === 'signed-in' && shown.left.length > 0 && (
            <ul className="unsent-list" aria-label="Text left here">
              {shown.left.map((item, i) => <Piece key={`${item.store} ${item.id} ${i}`} item={item} copy={env.copy} />)}
            </ul>
          )}
          <Stack as="footer" gap={1} align="center">
            {shown.state === 'signed-in' && <Text size="sm" weight="regular" tone="muted">{`Logged in as ${shown.email}`}</Text>}
            <Button kind="ghost" size="lg" href={docsUrl('home')}>Help</Button>
          </Stack>
        </div>
      </main>
    </DesignSystemProvider>
  )
}

const COPY = { ready: 'Copy', done: 'Copied', failed: 'Couldn’t copy. Select the text instead.' }

function Piece({ item, copy }: { item: LeftText; copy: UnsentEnv['copy'] }) {
  const name = useId()
  const button = useId()
  const [state, setState] = useState<keyof typeof COPY>('ready')
  return (
    <li>
      <SettingsCard>
        <Inline gap={3} justify="between" fullWidth className="unsent-piece-head">
          <h2 id={name}>{nameOf(item)}</h2>
          <Button id={button} size="md" aria-labelledby={`${button} ${name}`} onClick={() => void copy(item.text).then(() => setState('done'), () => setState('failed'))}>{state === 'done' ? COPY.done : COPY.ready}</Button>
        </Inline>
        <p className="unsent-text">{item.text}</p>
        <Text size="sm" weight="regular" tone="muted" role="status" className="unsent-said">{state === 'failed' ? COPY.failed : ''}</Text>
      </SettingsCard>
    </li>
  )
}
