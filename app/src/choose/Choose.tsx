import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Badge, Button, DesignSystemProvider, Icon, Inline, Kbd, LeganLogo, SettingsCard, SettingsRow, Spinner, Stack, Text, useHotkey } from '../design-system/signin.ts'
import { docsUrl } from '../lib/docs/docs.ts'
import { readPlaces } from '../lib/places/places.ts'
import { createAuthApi } from '../lib/remote/auth.ts'
import { APPS, factorySettings, type AppLink } from './apps.ts'
import { forgetLastApp, keepLastApp, readLastApp } from './lastApp.ts'
import { straightTo } from './straightTo.ts'
import './choose.css'

type Answer = Awaited<ReturnType<ReturnType<typeof createAuthApi>['session']>>
type Workspace = { slug: string; name: string }
type Session = { account: { id: string }; workspace: Workspace | null }
type Ready = { account: string; workspace: Workspace; last: string | null }
type Access = { enabled: boolean; mayEnable: boolean; mayBuild: boolean }

export type ChooseEnv = {
  session: () => Promise<Answer>
  factory: () => Promise<Answer>
  slug: () => string
  fromMenu: () => boolean
  show: (path: string) => void
  leave: (path: string) => void
  back: () => void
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
}

const OPEN: Access = { enabled: true, mayEnable: true, mayBuild: true }
const FACTORY_WAIT_MS = 1500
const STEPS: Partial<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

function useChoose(env: ChooseEnv, apps: readonly AppLink[]) {
  const [ready, setReady] = useState<Ready | null>(null)
  const [factory, setFactory] = useState(OPEN)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    let patience: ReturnType<typeof setTimeout> | undefined
    const fromMenu = env.fromMenu()
    const path = (slug: string) => '/' + slug + (fromMenu ? '?choose' : '')
    readPlaces()
    setFailed(false)
    const access = env.factory().then(answer => (answer.ok ? { ...OPEN, ...(answer.data as Partial<Access> | null) } : OPEN), () => OPEN)
    void access.then(now => { if (live) setFactory(now) })
    const accessSoon = () => Promise.race([access, new Promise<Access>(resolve => { patience = setTimeout(resolve, FACTORY_WAIT_MS, OPEN) })])

    async function open() {
      const answer = await env.session()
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
      if (!fromMenu) {
        const direct = straightTo(apps, last, null) ?? straightTo(apps, last, (await accessSoon()).enabled)
        if (!live) return
        const target = direct?.href(workspace.slug)
        if (target && target !== '/' + workspace.slug) return env.leave(target)
      }
      if (workspace.slug !== env.slug()) env.show(path(workspace.slug))
      setReady({ account, workspace, last })
    }
    void open().catch(() => { if (live) setFailed(true) })
    return () => {
      live = false
      clearTimeout(patience)
    }
  }, [env, apps, tries])
  return { ready, factory, failed, tries, retry: () => setTries(n => n + 1) }
}

const focusIfFree = (element: HTMLElement | null | undefined) => {
  if (document.activeElement === document.body) element?.focus()
}

export function Choose({ env = browser, apps = APPS }: { env?: ChooseEnv; apps?: readonly AppLink[] }) {
  const { ready, factory, failed, tries, retry } = useChoose(env, apps)
  useHotkey('escape', env.back, { enabled: env.fromMenu() })
  return (
    <DesignSystemProvider>
      <main className="choose" data-chosen-from={ready?.workspace.slug}>
        <div className="choose-col">
          <LeganLogo size={48} />
          <Stack gap={2} className="choose-head" align="center">
            <h1>Choose a product</h1>
            {ready && <Text as="h2" size="md" weight="regular" tone="muted"><bdi>{ready.workspace.name}</bdi></Text>}
          </Stack>
          <div className="choose-list">
            {ready ? <AppLinks ready={ready} apps={apps} factory={factory} /> : failed ? <Failed again={tries > 0} retry={retry} /> : (
              <Inline gap={2} role="status">
                <span aria-hidden="true"><Spinner /></span>
                <Text size="md" weight="regular" tone="muted">Loading products…</Text>
              </Inline>
            )}
          </div>
          <Inline as="footer" gap={1}>
            <Button kind="ghost" size="lg" href={docsUrl('home')}>Help</Button>
            <Button kind="ghost" size="lg" href="/logout" onClick={() => { if (ready) forgetLastApp(ready.account) }}>Log out</Button>
          </Inline>
        </div>
      </main>
    </DesignSystemProvider>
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

function AppLinks({ ready, apps, factory }: { ready: Ready; apps: readonly AppLink[]; factory: Access }) {
  const { account, workspace: { slug, name }, last } = ready
  const list = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const links = Array.from(list.current?.querySelectorAll('a') ?? [])
    focusIfFree(links.find(link => link.dataset['app'] === last) ?? links[0])
  }, [last, factory.enabled])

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
    links[(from + step + links.length) % links.length]?.focus()
  }

  const main = apps.filter(app => !app.minor)
  const minor = apps.filter(app => app.minor)
  const row = (app: AppLink, key: number) => {
    if (app.id === 'factory' && !factory.enabled) return <FactoryOff key={app.id} icon={app.icon} workspace={name} href={factory.mayEnable ? factorySettings(slug) : null} />
    const keep = () => keepLastApp(account, { app: app.id, slug })
    return (
      <SettingsRow key={app.id} compact={app.minor} href={app.href(slug)} data-app={app.id} aria-keyshortcuts={String(key)}
        onClick={keep}
        onAuxClick={event => { if (event.button === 1) keep() }}
        icon={<Icon name={app.icon} size={app.minor ? 16 : 20} />}
        label={<><Text size={app.minor ? 'sm' : 'lg'} weight="medium" tone="heading">{app.name}</Text>{app.minor && <Badge size="sm">{app.stage}</Badge>}</>}
        description={<Text size={app.minor ? 'xs' : 'sm'} weight="regular" tone="muted">{app.id === 'factory' && !factory.mayBuild ? 'Building isn’t open for your account yet.' : app.text}</Text>}
        control={<><Kbd aria-hidden="true">{String(key)}</Kbd><Icon name="chevronRight" size={14} /></>} />
    )
  }
  return (
    <nav ref={list} aria-label="Products" onKeyDown={onKeyDown}>
      {main.length > 0 && <SettingsCard flush>{main.map((app, i) => row(app, i + 1))}</SettingsCard>}
      {minor.length > 0 && <div className="choose-minor">{minor.map((app, i) => row(app, main.length + i + 1))}</div>}
    </nav>
  )
}

function FactoryOff({ icon, workspace, href }: { icon: string; workspace: string; href: string | null }) {
  return (
    <SettingsRow {...(href && { href, control: <Icon name="arrowRight" /> })}
      icon={<Icon name={icon} size={20} />}
      label={<Text size="lg" weight="medium" tone="heading">Factory is off</Text>}
      description={<Text size="sm" weight="regular" tone={href ? 'accent' : 'muted'}>{href ? 'Turn it on in workspace settings' : `Ask someone who manages ${workspace} to turn it on.`}</Text>} />
  )
}
