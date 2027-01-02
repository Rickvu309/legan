import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Button, Field, Icon, Inline, Input, Stack, Text } from '../../design-system/signin.ts'
import { workspaceAddress } from '../../lib/address.ts'
import type { createAuthApi } from '../../lib/remote/auth.ts'
import { decision } from './decision.ts'
import './join.css'

type Api = ReturnType<typeof createAuthApi.invitations>
type Inbox = Exclude<Awaited<ReturnType<Api['list']>>, null | 'expired'>
type Invitation = Inbox['invitations'][number]
type Account = { email: string; onChangeEmail: () => void; busy?: boolean; only?: boolean }
type Props = Account & {
  inbox: Inbox
  list?: Api['list']
  answer: Api['answer']
  leave: (path: string) => void
  onExpired?: () => void
  onCreate?: (notice: string) => void
}

export function SignedInAs({ email, onChangeEmail, busy, only = false, onCreate }: Account & { onCreate?: Props['onCreate'] }) {
  return <Stack gap={only ? 4 : 1} align="center" className="join-account" style={only ? undefined : { marginTop: 'var(--space-4)' }}>
    {email && <Text as="p" tone="muted">Signed in as <bdi>{email}</bdi></Text>}
    <Inline justify="center" gap={1} wrap>
      {onCreate && <Button kind="ghost" disabled={busy} onClick={() => onCreate('')}>Create a workspace</Button>}
      <Button kind={only ? 'secondary' : 'ghost'} disabled={busy} onClick={onChangeEmail}>Use another email</Button>
    </Inline>
  </Stack>
}

function description({ inviter, role, factory }: Invitation) {
  const as = `${role === 'Admin' ? 'an' : 'a'} ${role}${factory ? ' with Factory' : ''}`
  return inviter ? <><bdi>{inviter}</bdi> invited you as {as}.</> : `You’re invited as ${as}.`
}

export function Join({ inbox, list, answer, leave, onCreate, onExpired, email, onChangeEmail }: Props) {
  const [items, setItems] = useState(inbox.invitations)
  const [selected, select] = useState(items.length === 1 ? items[0] : undefined)
  const [name, setName] = useState(inbox.name ?? '')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [focus, setFocus] = useState<'name' | 'heading' | 'decline'>(selected ? 'name' : 'heading')
  const [busy, setBusy] = useState<'join' | 'decline' | null>(null)
  const [send] = useState(() => decision(answer))
  const input = useRef<HTMLInputElement>(null)
  const decline = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (busy) return
    const targets = { name: input, heading, decline }
    targets[focus].current?.focus()
  }, [selected?.id, error, focus, busy])
  const choose = useCallback((item?: Invitation, message = '') => {
    select(item)
    setName(current => current || (inbox.name ?? ''))
    setError('')
    setNotice(message)
    setFocus(item && !selected ? 'name' : 'heading')
  }, [inbox.name, selected])
  const generation = useRef(0)
  useLayoutEffect(() => {
    if (!list) return
    let latest = 0
    const refresh = async () => {
      if (document.hidden) return
      const request = ++latest
      const data = await list()
      if (request !== latest) return
      if (data === 'expired') return onExpired?.()
      if (!data || busy) return
      const next = data.invitations
      const same = next.find(item => item.id === selected?.id)
      if (!next.length && onCreate) return onCreate('Invitation closed.')
      setItems(next)
      if (same) select(same)
      else if (selected || next.length === 1) {
        choose(next.length === 1 ? next[0] : undefined, selected ? 'Previous invitation closed.' : '')
      }
    }
    const restored = (event: PageTransitionEvent) => { if (event.persisted) void refresh() }
    document.addEventListener('visibilitychange', refresh)
    addEventListener('pageshow', restored)
    return () => {
      latest++
      document.removeEventListener('visibilitychange', refresh)
      removeEventListener('pageshow', restored)
    }
  }, [list, selected, busy, choose, onExpired, onCreate])
  useLayoutEffect(() => () => { generation.current++ }, [])
  const respond = async (accept: boolean) => {
    if (!selected) return
    const pending = send(selected.id, accept, name)
    if (!pending) return
    setFocus(accept ? 'name' : 'decline')
    if ('message' in pending) {
      setError(pending.message)
      input.current?.focus()
      return
    }
    setBusy(accept ? 'join' : 'decline')
    setNotice('')
    setError('')
    const request = generation.current
    const result = await pending
    if (request !== generation.current) return
    if (result.status === 'accepted') return leave(workspaceAddress(result.slug))
    if (result.status === 'expired') return onExpired?.()
    const updated = result.status === 'ended' && list ? await list() : null
    if (request !== generation.current) return
    if (updated === 'expired') return onExpired?.()
    setBusy(null)
    if (result.status === 'invalid') return setError(result.message)
    if (result.status === 'failed' || result.status === 'busy') {
      setNotice(result.status === 'busy' ? 'Workspace busy. Try again.' : 'Couldn’t send your answer. Try again.')
      return
    }
    const next = (updated?.invitations ?? items).filter(item => item.id !== selected.id)
    const replacement = updated && next.some(item => !items.some(previous => previous.id === item.id))
    let message = ''
    if (result.status === 'ended') {
      if (replacement) message = 'Invitation replaced. Review the new one.'
      else if (list && !updated) message = 'Invitation closed. Reload to check for new ones.'
      else message = 'Invitation closed. Ask for a new one.'
    }
    if (!next.length && onCreate) return onCreate(message)
    setItems(next)
    choose(replacement && next.length > 1 ? undefined : next[0], message)
  }
  const size = onCreate ? 'lg' : 'md'
  return <Stack gap={4} fullWidth className="join-form" onKeyDown={event => { if (event.key === 'Enter' && event.repeat) event.preventDefault() }}>
    <Stack gap={2}>
      <Text as="h1" variant="title" tone="heading" tabIndex={-1} ref={heading}>{selected ? <>Join <bdi>{selected.workspace}</bdi></> : items.length ? 'Invitations' : 'No invitations'}</Text>
      {selected && <Text as="p" size="md" tone="muted">{description(selected)}</Text>}
      {notice && <Text role="alert" tone="error">{notice}</Text>}
    </Stack>
    {selected ? <Stack as="form" gap={3} noValidate onSubmit={event => { event.preventDefault(); void respond(true) }}>
      <Field label="Your name" error={error}>
        <Input size={size} pill={!!onCreate} ref={input} name="name" autoComplete="name"
          readOnly={!!busy} value={name} onChange={event => { setName(event.target.value); setError('') }} />
      </Field>
      <Button kind="primary" size={size} type="submit" disabled={!!busy} loading={busy === 'join'}
        onClick={event => { if (event.detail > 1) event.preventDefault() }}>{busy === 'join' ? 'Joining…' : 'Join'}</Button>
      <Inline justify="center" wrap gap={1}>
        <Button kind="ghost" ref={decline} disabled={!!busy} loading={busy === 'decline'}
          onClick={event => { if (event.detail <= 1) void respond(false) }}>{busy === 'decline' ? 'Declining…' : 'Decline'}</Button>
        {items.length > 1 && <Button kind="ghost" disabled={!!busy} onClick={() => choose()}>All invitations</Button>}
      </Inline>
    </Stack> : items.map(item => <Button key={item.id} className="join-choice" onClick={() => choose(item)}>
      <Stack as="span" gap={1} fullWidth><Text size="md" tone="heading"><bdi>{item.workspace}</bdi></Text><Text weight="normal" tone="muted">{description(item)}</Text></Stack>
      <Icon name="chevronRight" color="var(--muted)" />
    </Button>)}
    <SignedInAs email={email} onChangeEmail={onChangeEmail} busy={!!busy} only={!items.length} onCreate={onCreate} />
  </Stack>
}
