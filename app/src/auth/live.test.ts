import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { useLiveSignIn } from './live.ts'
import type { AuthResult, CodeProps, EmailProps, Goal, LinkProps, SignInFlow, WorkspaceProps } from './live.ts'

const ORIGIN = 'https://legan.test'
const EMAIL = 'ada@example.com'
const CONSENT = `/oauth/authorize?ask=${'Ab0_-'.padEnd(43, 'x')}`
const ONWARD = `/login?open&next=${encodeURIComponent(CONSENT)}`
const TO_CONSENT = `?next=${encodeURIComponent(CONSENT)}`

const listen = { addEventListener() {}, removeEventListener() {} }
const document = { ...listen, visibilityState: 'visible', activeElement: null, body: null }
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ...listen, document, window: { ...listen, document, HTMLIFrameElement: class {} } })

const reached = (data: unknown): AuthResult => ({ ok: true, status: 200, data })
const refused: AuthResult = { ok: false, status: 401, code: 'unauthenticated' }
const known = { account: { email: EMAIL }, workspace: { slug: 'acme' } }
const unnamed = { account: { email: EMAIL }, workspace: null }

async function open(t: TestContext, { search, hash = '', session = refused, verified = known, onward }: { search: string; hash?: string; session?: AuthResult; verified?: typeof known | typeof unnamed; onward?: string }) {
  const left: string[] = []
  const started: (Goal | undefined)[] = []
  let wall = Date.now()
  let flow: SignInFlow | undefined
  const env: Parameters<typeof useLiveSignIn>[0] = {
    auth: {
      session: async () => session,
      start: async (_, goal) => { started.push(goal); return reached(null) },
      openLink: async () => reached({ email: EMAIL }),
      verify: async () => reached({ ...verified, ...(onward && { onward }) }),
      workspace: async () => reached(known),
    },
    location: () => ({ pathname: '/login', search, hash, origin: ORIGIN }),
    replaceAddress: () => {},
    leave: path => { left.push(path) },
    now: () => wall,
  }
  function Page() {
    flow = useLiveSignIn(env)
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  await act(async () => root.render(createElement(Page)))
  t.after(() => act(async () => root.unmount()))
  const press = async <Props>(step: SignInFlow['step'], does: (props: Props) => void) => {
    assert.equal(flow?.step, step)
    await act(async () => does(flow?.props as Props))
  }
  return {
    left,
    started,
    async byCode() {
      await press<EmailProps>('email', props => props.onEmailChange(EMAIL))
      await press<EmailProps>('email', props => props.onSubmit())
      await press<CodeProps>('code', props => props.onCodeChange('123456'))
    },
    async asksForSecondMail() {
      await press<EmailProps>('email', props => props.onEmailChange(EMAIL))
      await press<EmailProps>('email', props => props.onSubmit())
      wall += 60_000
      await act(async () => t.mock.timers.tick(1000))
      await press<CodeProps>('code', props => props.onResend())
    },
    byLink: () => press<LinkProps>('link', props => props.onSubmit()),
    async namesWorkspace() {
      assert.deepEqual(left, [])
      await press<WorkspaceProps>('workspace', props => props.onNameChange('Acme'))
      await press<WorkspaceProps>('workspace', props => props.onSubmit())
    },
  }
}

test('a code leads back to the consent page, and the server is told of it for the link in the mail', async t => {
  const page = await open(t, { search: TO_CONSENT })
  await page.byCode()
  assert.deepEqual(page.started, [{ next: CONSENT }])
  assert.deepEqual(page.left, [CONSENT])
})

test('the second email also leads back to the consent page', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const page = await open(t, { search: TO_CONSENT })
  await page.asksForSecondMail()
  assert.deepEqual(page.started, [{ next: CONSENT }, { next: CONSENT }])
})

test('a person on the way to a product keeps the product when the page to come back to is the consent page', async t => {
  const goal = { app: 'office', next: CONSENT }
  const page = await open(t, { search: `?${new URLSearchParams(goal)}` })
  await page.byCode()
  assert.deepEqual(page.started, [goal])
  assert.deepEqual(page.left, [`/login?open&${new URLSearchParams(goal)}`])
})

test('a link leads to the consent page the server remembered, whatever browser opens it', async t => {
  const page = await open(t, { search: '?mail', hash: '#token=x', onward: ONWARD })
  await page.byLink()
  assert.deepEqual(page.left, [ONWARD])
})

test('a session that is already open leads to the consent page', async t => {
  for (const search of [TO_CONSENT, ONWARD.slice('/login'.length)]) {
    const page = await open(t, { search, session: reached(known) })
    assert.deepEqual(page.left, [CONSENT])
  }
})

test('a new person comes to the consent page after naming a workspace, by code, by link and with a session', async t => {
  const code = await open(t, { search: TO_CONSENT, verified: unnamed })
  await code.byCode()
  await code.namesWorkspace()
  assert.deepEqual(code.left, [CONSENT])

  const link = await open(t, { search: '?mail', hash: '#token=x', verified: unnamed, onward: ONWARD })
  await link.byLink()
  await link.namesWorkspace()
  assert.deepEqual(link.left, [ONWARD])

  const session = await open(t, { search: TO_CONSENT, session: reached(unnamed) })
  await session.namesWorkspace()
  assert.deepEqual(session.left, [CONSENT])
})

test('any other page to come back to is still one of the workspace, and the server is not told of it', async t => {
  for (const [next, path] of [['/acme/inbox?a=b', '/acme/inbox?a=b'], ['/app/inbox', '/acme/inbox'], ['/oauth/other', '/acme'], [`${CONSENT}&state=1`, '/acme']] as const) {
    const page = await open(t, { search: `?next=${encodeURIComponent(next)}` })
    await page.byCode()
    assert.deepEqual(page.started, [{}])
    assert.deepEqual(page.left, [path])
  }
})
