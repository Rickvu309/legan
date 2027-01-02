import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react'
import { Badge, Button, DesignSystemProvider, Icon, Inline, Kbd, LeganLogo, Popover, Spinner, Stack, Text, useHotkey, usePopover } from '../design-system/signin.ts'
import { docsUrl } from '../lib/docs/docs.ts'
import { readPlaces } from '../lib/places/places.ts'
import { createAuthApi } from '../lib/remote/auth.ts'
import { CHOICES, factorySettings, type AppLink } from './apps.ts'
import { keepLastApp, readLastApp } from './lastApp.ts'
import { factoryAccess, isClosed, landing, type Access } from './straightTo.ts'
import { ProductArt } from './ProductArt.tsx'
import './choose.css'

type Leave = ReturnType<typeof createAuthApi>['leaving']
type Leaver = Awaited<ReturnType<Leave>>
type Leaving = Parameters<Parameters<Leave>[0]['show']>[0]
type Known = ComponentProps<typeof LeavingDialog>['known']
type SignOut = Pick<ReturnType<typeof createAuthApi>, 'signOut' | 'behind'>
type Answer = Awaited<ReturnType<ReturnType<typeof createAuthApi>['session']>>
type Workspace = { slug: string; name: string }
type Session = { signIn?: string; officeClosed?: true; account: { id: string; email?: string }; workspace: Workspace | null }
type Ready = { signIn: string | undefined; account: string; email: string | undefined; workspace: Workspace; last: string | null; officeClosed: boolean }

export type ChooseEnv = SignOut & {
  session: () => Promise<Answer>
  factory: () => Promise<Answer>
  slug: () => string
  fromMenu: () => boolean
  show: (path: string) => void
  leave: (path: string) => void
  back: () => void
  again: () => void
  leaving: Leave
}

const api = createAuthApi()
const browser: ChooseEnv = {
  session: api.session,
  factory: api.factory,
  slug: () => location.pathname.split('/')[1] ?? '',
  fromMenu: () => new URLSearchParams(location.search).has('choose'),
  show: path => history.replaceState(null, '', path),
  leave: path => location.replace(path),
  back: () => history.back(),
  again: () => location.reload(),
  signOut: api.signOut,
  behind: api.behind,
  leaving: api.leaving,
}

const OPEN = factoryAccess()
const DENIED = factoryAccess({ mayUse: false })
const FACTORY_WAIT_MS = 1500
const WARM_AFTER_MS = 1000
const LOADS_WITHIN_MS = 3000
const ANOTHER_ACCOUNT = 409
const question = () => import('../leaving/Leaving.tsx').then(m => ({ default: m.LeavingDialog }))
const LeavingDialog = lazy(question)
const STEPS: Partial<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

function useChoose(env: ChooseEnv, apps: readonly AppLink[]) {
  const [ready, setReady] = useState<Ready | null>(null)
  const [factory, setFactory] = useState<Access | null>(null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    let patience: ReturnType<typeof setTimeout> | undefined
    const fromMenu = env.fromMenu()
    const path = (slug: string) => '/' + slug + (fromMenu ? '?choose' : '')
    readPlaces()
    setFailed(false)
    const sessionAnswer = env.session()
    setFactory(null)
    const access = env.factory().then(answer => {
      if (answer.ok) return factoryAccess(answer.data as Partial<Access> | null)
      return answer.status === 403 || answer.status === 404 ? DENIED : OPEN
    }, () => OPEN)
    void access.then(now => { if (live) setFactory(now) })

    async function open() {
      const answer = await sessionAnswer
      if (!live) return
      const session = answer.ok ? answer.data as Session | null : null
      if (!session) {
        if (answer.status === 401) env.leave('/login?next=' + encodeURIComponent(path(env.slug())))
        else setFailed(true)
        return
      }
      const { account: { id: account }, workspace } = session
      if (!workspace) return env.leave('/login')
      const kept = readLastApp(account)
      const last = kept?.slug === workspace.slug ? kept.app : null
      const officeClosed = session.officeClosed === true
      const accessSoon = Promise.race([access, new Promise<Access>(resolve => { patience = setTimeout(resolve, FACTORY_WAIT_MS, OPEN) })])
      void accessSoon.then(now => { if (live) setFactory(now) })
      if (!fromMenu && !api.notices.current().missed && !api.notices.current().words.length) {
        const direct = landing(apps, officeClosed, last, null) ?? landing(apps, officeClosed, last, await accessSoon)
        if (!live) return
        const target = direct?.href(workspace.slug)
        if (target && target !== '/' + workspace.slug) return env.leave(target)
      }
      if (workspace.slug !== env.slug()) env.show(path(workspace.slug))
      setReady({ signIn: session.signIn, account, email: session.account.email, workspace, last, officeClosed })
    }
    void open().catch(() => { if (live) setFailed(true) })
    return () => {
      live = false
      clearTimeout(patience)
    }
  }, [env, apps, tries])
  return { ready, factory, failed, tries, retry: () => setTries(n => n + 1) }
}

function useLogOut(env: ChooseEnv, known: string | undefined, signIn: string | undefined) {
  const [leaving, setLeaving] = useState<Leaving>(null)
  const [names, setNames] = useState<Known>(undefined)
  const [stuck, setStuck] = useState<boolean | 'reload'>(false)
  const failed = (status?: number) => setStuck(status === 412 ? 'reload' : true)
  const leaver = useRef<Promise<Leaver> | null>(null)
  const open = (account: string, name = signIn) => (leaver.current ??= Promise.all([env.leaving({ account, signIn: name, show: setLeaving, known: records => setNames({ documents: [], issues: [], projects: [], ...records } as Known), leave: env.leave, again: env.again, behind: env.behind, failed }), question()]).then(([there]) => there))
  const warm = useRef(open)
  warm.current = open
  useEffect(() => {
    if (!known) return
    const timer = setTimeout(() => void warm.current(known).then(there => there.warm()).catch(() => { leaver.current = null }), WARM_AFTER_MS)
    return () => clearTimeout(timer)
  }, [known])

  async function load(): Promise<Leaver | null> {
    const answer = known ? null : await env.session()
    const account = known ?? (answer?.ok ? (answer.data as Session | null)?.account.id : null)
    return account ? open(account, answer?.ok ? (answer.data as Session).signIn : signIn) : null
  }
  async function outUnasked() {
    const answer = known ? await env.signOut(known, ...(signIn === undefined ? [] : [signIn])) : null
    if (answer?.status === ANOTHER_ACCOUNT) return env.again()
    if (answer && !answer.ok && answer.status !== 401) return failed(answer.status)
    env.behind()
    env.leave(answer ? '/login?here' : '/logout')
  }
  const press = async () => {
    setStuck(false)
    const there = await Promise.race([load().catch(() => null), new Promise<null>(resolve => setTimeout(resolve, LOADS_WITHIN_MS, null))])
    if (there) await there.press().catch(() => setStuck(true))
    else await outUnasked()
  }
  const answer = (step: 'stay' | 'lose') => void leaver.current?.then(there => there[step]())
  return { leaving, names, stuck, press, answer }
}

const focusIfFree = (element: HTMLElement | null | undefined) => {
  if (document.activeElement === document.body) element?.focus()
}

export function Choose({ env = browser, apps = CHOICES }: { env?: ChooseEnv; apps?: readonly AppLink[] }) {
  const { ready, factory, failed, tries, retry } = useChoose(env, apps)
  const { leaving, names, stuck, press, answer } = useLogOut(env, ready?.account, ready?.signIn)
  useHotkey('escape', env.back, { enabled: env.fromMenu() && !leaving })
  return (
    <DesignSystemProvider>
      <main className="choose" data-chosen-from={ready?.workspace.slug}>
        <div className="choose-col">
          <h1 aria-label="Choose a product" className="choose-brand">
            <LeganLogo size={44} color="currentColor" />Legan
          </h1>
          <div className="choose-list">
            {ready ? <AppLinks ready={ready} apps={apps} factory={factory} /> : failed ? <Failed again={tries > 0} retry={retry} /> : (
              <Inline gap={2} role="status">
                <span aria-hidden="true"><Spinner /></span>
                <Text size="md" weight="regular" tone="muted">Loading products…</Text>
              </Inline>
            )}
          </div>
          {stuck && <Text as="p" role="alert" size="md" weight="regular"> {stuck === 'reload' ? <>You logged in again after this page opened, so you’re still logged in. Reload the page, then log out. <Button kind="ghost" onClick={env.again}>Reload</Button></> : 'Logging out didn’t work. Try again.'}</Text>}
          <Account ready={ready} onLogOut={() => void press()} />
        </div>
        {leaving && <Suspense><LeavingDialog leaving={leaving} {...(names && { known: names })} onStay={() => answer('stay')} onLose={() => answer('lose')} /></Suspense>}
      </main>
    </DesignSystemProvider>
  )
}

function Account({ ready, onLogOut }: { ready: Ready | null; onLogOut: () => void }) {
  const menu = usePopover()
  const help = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (menu.open) help.current?.focus({ preventScroll: true })
  }, [menu.open])
  const name = ready?.workspace.name ?? 'Account'
  return (
    <footer className="choose-footer">
      <h2 aria-label={name}>
        <Button ref={menu.ref} className="choose-account" kind="ghost" size="lg" onClick={menu.toggle}
          aria-haspopup="dialog" aria-expanded={menu.open} aria-label={ready ? 'Account: ' + name : name}>
          {ready && <span className="choose-avatar" aria-hidden="true" data-initial={Array.from(name)[0]?.toUpperCase()} />}
          <bdi>{name}</bdi>
          <Icon name="chevronRight" size={12} />
        </Button>
      </h2>
      {menu.open && <Popover anchor={menu.anchor} align="center" onClose={menu.close} label="Account" className="choose-panel">
        {ready && <Stack className="choose-identity" gap={1}>
          <Text size="md" weight="medium" tone="heading"><bdi>{name}</bdi></Text>
          {ready.email && <Text weight="regular" tone="muted"><bdi>{ready.email}</bdi></Text>}
        </Stack>}
        <Button ref={help} kind="ghost" size="lg" href={docsUrl('home')}>Help</Button>
        <Button kind="ghost" size="lg" onClick={() => { menu.close(); onLogOut() }}>Log out</Button>
      </Popover>}
    </footer>
  )
}

function Failed({ again, retry }: { again: boolean; retry: () => void }) {
  const button = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (again) focusIfFree(button.current)
  }, [again])
  return (
    <Stack gap={4} align="center">
      <Text as="p" role="alert" size="md" weight="regular">Couldn’t reach Legan. Check your connection.</Text>
      <Button ref={button} kind="primary" size="lg" onClick={retry}>Try again</Button>
    </Stack>
  )
}

function AppLinks({ ready, apps, factory }: { ready: Ready; apps: readonly AppLink[]; factory: Access | null }) {
  const { account, workspace: { slug }, last, officeClosed } = ready
  const list = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const links = Array.from(list.current?.querySelectorAll('a') ?? [])
    focusIfFree((!officeClosed && links.find(link => link.dataset['app'] === last)) || links[0])
  }, [last, factory, officeClosed])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing) return
    const links = Array.from(event.currentTarget.querySelectorAll('a'))
    if (/^[1-9]$/.test(event.key)) {
      const choice = links.find(link => link.getAttribute('aria-keyshortcuts') === event.key)
      if (event.repeat || !choice) return
      event.preventDefault()
      choice.click()
      return
    }
    const step = STEPS[event.key]
    const from = links.findIndex(link => link === document.activeElement)
    if (!step || from < 0) return
    event.preventDefault()
    const vertical = event.key === 'ArrowDown' || event.key === 'ArrowUp'
    const column = links.filter(link => link.offsetLeft === links[from]!.offsetLeft)
    const group = vertical && column.length > 1 ? column : links
    group[(group.indexOf(links[from]!) + step + group.length) % group.length]?.focus()
  }

  return (
    <nav ref={list} aria-label="Products" onKeyDown={onKeyDown}>
      {apps.map((app, index) => {
        if (!officeClosed && app.id === 'factory' && !factory?.mayUse) return null
        const off = !officeClosed && app.id === 'factory' && !factory?.enabled
        const closed = isClosed(app, officeClosed)
        const title = off ? 'Factory is off' : app.name
        const description = off
          ? factory?.mayEnable ? 'Turn it on in workspace settings' : 'Ask the Owner to turn it on in workspace settings.'
          : app.id === 'factory' && !factory?.mayBuild ? 'Building isn’t open for your account yet.' : app.text
        const body = (
          <>
            <ProductArt id={app.id} icon={app.icon} />
            <span className="choose-copy">
              <span className="choose-name">{title}{(closed || app.minor) && <Badge size="sm">{closed ? 'Private beta' : app.stage}</Badge>}</span>
              <span className="choose-description">{description}</span>
            </span>
          </>
        )
        if (closed) return <div className="choose-option" key={app.id} role="group" aria-disabled="true" aria-label={`${app.name}, private beta, can’t be opened yet`}>{body}</div>
        if (off && !factory?.mayEnable) return <div className="choose-option" key={app.id}>{body}</div>
        const keep = () => { if (!off) keepLastApp(account, { app: app.id, slug }) }
        return (
          <a className="choose-option" key={app.id} href={off ? factorySettings(slug) : app.href(slug)}
            data-app={off ? undefined : app.id} aria-keyshortcuts={off ? undefined : String(index + 1)}
            onClick={keep} onAuxClick={event => { if (event.button === 1) keep() }}>
            {body}
            {!off && <Kbd aria-hidden="true">{String(index + 1)}</Kbd>}
            <Icon name="arrowRight" size={16} />
          </a>
        )
      })}
    </nav>
  )
}
