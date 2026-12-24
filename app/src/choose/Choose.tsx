import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Button, DesignSystemProvider, Icon, Inline, Kbd, LeganLogo, SettingsCard, SettingsRow, Spinner, Stack, Text } from '../design-system/signin.ts'
import { docsUrl } from '../lib/docs/docs.ts'
import { readPlaces } from '../lib/places/places.ts'
import { createAuthApi } from '../lib/remote/auth.ts'
import { APPS, factorySettings, type AppLink } from './apps.ts'
import { keepLastApp, readLastApp } from './lastApp.ts'
import './choose.css'

type Answer = Awaited<ReturnType<ReturnType<typeof createAuthApi>['session']>>
type Workspace = { slug: string; name: string }
type Access = { enabled: boolean; mayEnable: boolean; mayBuild: boolean }

export type ChooseEnv = {
  session: () => Promise<Answer>
  factory: () => Promise<Answer>
  slug: () => string
  show: (path: string) => void
  leave: (path: string) => void
}

const api = createAuthApi()
const browser: ChooseEnv = {
  session: api.session,
  factory: api.factory,
  slug: () => location.pathname.split('/')[1] ?? '',
  show: path => history.replaceState(null, '', path),
  leave: path => location.replace(path),
}

const OPEN: Access = { enabled: true, mayEnable: true, mayBuild: true }
const SHORT_LIST = 3
const STEPS: Partial<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

function useChoose(env: ChooseEnv) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [factory, setFactory] = useState(OPEN)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    readPlaces()
    setFailed(false)
    void env.session().then(answer => {
      if (!live) return
      const data = answer.ok ? answer.data as { workspace: Workspace | null } | null : null
      if (data?.workspace) {
        if (data.workspace.slug !== env.slug()) env.show('/' + data.workspace.slug)
        setWorkspace(data.workspace)
      } else if (data) env.leave('/login')
      else if (answer.status === 401) env.leave('/login?next=' + encodeURIComponent('/' + env.slug()))
      else setFailed(true)
    })
    void env.factory().then(answer => {
      if (live && answer.ok) setFactory({ ...OPEN, ...(answer.data as Partial<Access> | null) })
    })
    return () => { live = false }
  }, [env, tries])
  return { workspace, factory, failed, tries, retry: () => setTries(n => n + 1) }
}

const focusIfFree = (element: HTMLElement | null | undefined) => {
  if (document.activeElement === document.body) element?.focus()
}

export function Choose({ env = browser, apps = APPS }: { env?: ChooseEnv; apps?: readonly AppLink[] }) {
  const { workspace, factory, failed, tries, retry } = useChoose(env)
  return (
    <DesignSystemProvider>
      <main className="choose" data-chosen-from={workspace?.slug} data-long={apps.length > SHORT_LIST || undefined} style={{ '--choose-apps': apps.length } as CSSProperties}>
        <div className="choose-col">
          <LeganLogo size={48} />
          <Stack gap={2} className="choose-head" align="center">
            <h1>Choose an app</h1>
            {workspace && <Text as="h2" size="md" weight="regular" tone="muted">{workspace.name}</Text>}
          </Stack>
          <div className="choose-list">
            {workspace ? <AppLinks workspace={workspace} apps={apps} factory={factory} /> : failed ? <Failed again={tries > 0} retry={retry} /> : (
              <Inline gap={2} role="status">
                <span aria-hidden="true"><Spinner /></span>
                <Text size="md" weight="regular" tone="muted">Checking your session…</Text>
              </Inline>
            )}
          </div>
          <Inline as="footer" gap={1}>
            <Button kind="ghost" size="lg" href={docsUrl('home')}>Help</Button>
            <Button kind="ghost" size="lg" href="/logout">Log out</Button>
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
      <Text as="p" role="alert" size="md" weight="regular" tone="muted">We couldn’t load your apps.</Text>
      <Button ref={button} kind="primary" size="lg" onClick={retry}>Try again</Button>
    </Stack>
  )
}

function AppLinks({ workspace: { slug, name }, apps, factory }: { workspace: Workspace; apps: readonly AppLink[]; factory: Access }) {
  const list = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const links = Array.from(list.current?.querySelectorAll('a') ?? [])
    const last = readLastApp()
    focusIfFree(links.find(link => link.dataset['app'] === last) ?? links[0])
  }, [factory.enabled])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing) return
    const links = Array.from(event.currentTarget.querySelectorAll('a'))
    if (/^[1-9]$/.test(event.key)) {
      const choice = links[Number(event.key) - 1]
      if (event.repeat || !choice?.dataset['app']) return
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

  return (
    <nav ref={list} aria-label="Apps" onKeyDown={onKeyDown}>
      <SettingsCard flush>
        {apps.map((app, i) => app.id === 'factory' && !factory.enabled ? <FactoryOff key={app.id} icon={app.icon} workspace={name} href={factory.mayEnable ? factorySettings(slug) : null} /> : (
          <SettingsRow key={app.id} href={app.href(slug)} data-app={app.id} aria-keyshortcuts={String(i + 1)}
            onClick={() => keepLastApp(app.id)}
            onAuxClick={event => { if (event.button === 1) keepLastApp(app.id) }}
            icon={<Icon name={app.icon} size={20} />}
            label={<Text size="lg" weight="medium" tone="heading">{app.name}</Text>}
            description={<Text size="sm" weight="regular" tone="muted">{app.id === 'factory' && !factory.mayBuild ? 'Building isn’t open for your account yet.' : app.text}</Text>}
            control={<><Kbd aria-hidden="true">{String(i + 1)}</Kbd><Icon name="chevronRight" size={14} /></>} />
        ))}
      </SettingsCard>
    </nav>
  )
}

function FactoryOff({ icon, workspace, href }: { icon: string; workspace: string; href: string | null }) {
  return (
    <SettingsRow {...(href && { href, control: <Icon name="arrowRight" /> })}
      icon={<Icon name={icon} size={20} />}
      label={<Text size="lg" weight="medium" tone="heading">Factory is off</Text>}
      description={<Text size="sm" weight="regular" tone={href ? 'accent' : 'muted'}>{href ? 'Turn it on in Settings' : `Ask someone who manages ${workspace} to turn it on.`}</Text>} />
  )
}
