import { useEffect, useState } from 'react'
import { Button, DesignSystemProvider, LeganLogo, Stack, Text } from '../design-system/signin.ts'
import { otherAddress, readPlaces } from '../lib/places/places.ts'
import { createAuthApi } from '../lib/remote/auth.ts'
import './choose.css'

type Answer = Awaited<ReturnType<ReturnType<typeof createAuthApi>['session']>>
type Workspace = { slug: string; name: string }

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

const addressOf = (workspace: Workspace, page: string, path = ''): string => `${otherAddress(page) ?? ''}/${workspace.slug}${path}`

function useChoose(env: ChooseEnv) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [factoryOff, setFactoryOff] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    readPlaces()
    setFailed(false)
    void env.session().then(answer => {
      if (!live) return
      const found = answer.ok ? (answer.data as { workspace: Workspace | null }).workspace : null
      if (found) {
        if (found.slug !== env.slug()) env.show('/' + found.slug)
        setWorkspace(found)
      } else if (answer.ok) env.leave('/login')
      else if (answer.status === 401) env.leave('/login?next=' + encodeURIComponent('/' + env.slug()))
      else setFailed(true)
    })
    void env.factory().then(answer => {
      if (live && answer.ok) setFactoryOff((answer.data as { enabled?: boolean } | null)?.enabled === false)
    })
    return () => { live = false }
  }, [env, tries])
  return { workspace, factoryOff, failed, retry: () => setTries(n => n + 1) }
}

export function Choose({ env = browser }: { env?: ChooseEnv }) {
  const { workspace, factoryOff, failed, retry } = useChoose(env)
  return (
    <DesignSystemProvider>
      <main className="choose" data-chosen-from={workspace?.slug}>
        <LeganLogo size={48} />
        {workspace && <Ready workspace={workspace} factoryOff={factoryOff} />}
        {failed && (
          <Stack gap={4} className="choose-col">
            <Text as="h1" size="xl" weight="semibold" tone="heading">Unable to open your workspace</Text>
            <Text as="p" size="md" tone="muted">Check your connection, then try again.</Text>
            <Button kind="primary" onClick={retry}>Try again</Button>
          </Stack>
        )}
      </main>
    </DesignSystemProvider>
  )
}

function Ready({ workspace, factoryOff }: { workspace: Workspace; factoryOff: boolean }) {
  return (
    <Stack gap={6} className="choose-col">
      <Stack gap={2}>
        <Text as="h1" size="xl" weight="semibold" tone="heading">{workspace.name}</Text>
        <Text as="p" size="md" tone="muted">Choose where to work.</Text>
      </Stack>
      <ul className="choose-apps">
        <li>
          <a className="choose-app" href={addressOf(workspace, '/issues')}><strong>Task</strong><span>Issues, projects, documents and chats</span></a>
        </li>
        <li>
          {factoryOff ? (
            <div className="choose-app">
              <strong>Factory</strong>
              <span>The software factory is off for this workspace.</span>
              <a href={addressOf(workspace, '/settings', '/settings/factory')}>Turn it on in Settings</a>
            </div>
          ) : <a className="choose-app" href={addressOf(workspace, '/factory', '/factory')}><strong>Factory</strong><span>Requirements, blueprints, work orders and tests</span></a>}
        </li>
      </ul>
      <Button kind="ghost" href="/logout">Log out</Button>
    </Stack>
  )
}
