import { useEffect, useState } from 'react'
import { api, remote, signOut } from '../../lib/remote/index.ts'
import { createAuthApi } from '../../lib/remote/auth.ts'
import { useStore } from '../../lib/store.ts'
import { Invitations } from './Invitations.tsx'

export { Invitations }

function Page() {
  const email = useStore(s => s.session.email ?? '')
  const online = remote()
  const [requests] = useState(() => createAuthApi.invitations(api().request))
  const [inbox, show] = useState<Awaited<ReturnType<typeof requests.list>>>()
  useEffect(() => {
    if (!online || inbox !== undefined) return
    let latest = 0
    const load = () => {
      const request = ++latest
      void requests.list().then(data => { if (request === latest) show(data) })
    }
    const shown = () => { if (!document.hidden) load() }
    const restored = (event: PageTransitionEvent) => { if (event.persisted) shown() }
    document.addEventListener('visibilitychange', shown)
    addEventListener('pageshow', restored)
    load()
    return () => {
      latest++
      document.removeEventListener('visibilitychange', shown)
      removeEventListener('pageshow', restored)
    }
  }, [requests, inbox, online])
  return <Invitations email={email} answer={requests.answer} {...online ? { inbox, list: requests.list } : { inbox: { name: null, invitations: [] } }}
    onChangeEmail={() => void signOut()} leave={path => location.replace(path)} onRetry={() => show(undefined)} />
}

export const routes = [
  { path: '/invitations', area: 'home', layout: 'home', Component: Page },
]
