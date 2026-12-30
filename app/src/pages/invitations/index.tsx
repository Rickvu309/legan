import { useEffect, useState } from 'react'
import { api, remote, signOut } from '../../lib/remote/index.ts'
import { createAuthApi } from '../../lib/remote/auth.ts'
import { useStore } from '../../lib/store.ts'
import { Invitations } from './Invitations.tsx'

export { Invitations }

function Page() {
  const email = useStore(s => s.people.find(person => person.id === s.session.me)?.email ?? '')
  const [requests] = useState(() => createAuthApi.invitations(api().request))
  const [attempt, retry] = useState(0)
  const [inbox, show] = useState<Awaited<ReturnType<typeof requests.list>>>()
  useEffect(() => {
    if (!remote()) return
    let current = true
    void requests.list().then(data => { if (current) show(data) })
    return () => { current = false }
  }, [requests, attempt])
  return <Invitations email={email} inbox={remote() ? inbox : { name: null, invitations: [] }} answer={requests.answer}
    onChangeEmail={() => void signOut()} leave={path => location.replace(path)} onRetry={() => { show(undefined); retry(n => n + 1) }} />
}

export const routes = [
  { path: '/invitations', area: 'home', layout: 'home', Component: Page },
]
