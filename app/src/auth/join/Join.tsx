import { useLayoutEffect, useRef, useState } from 'react'
import { Button, Field, Input, Stack, Text } from '../../design-system/signin.ts'
import { workspaceAddress } from '../../lib/address.ts'
import type { createAuthApi } from '../../lib/remote/auth.ts'
import './join.css'

type Api = ReturnType<typeof createAuthApi.invitations>
type Inbox = Exclude<Awaited<ReturnType<Api['list']>>, null | 'expired'>
type Invitation = Inbox['invitations'][number]
type Account = { email: string; onChangeEmail: () => void; busy?: boolean }
type Props = Account & {
  inbox: Inbox
  answer: Api['answer']
  leave: (path: string) => void
  onExpired?: () => void
  onCreate?: (notice: string) => void
}

export function SignedInAs({ email, onChangeEmail, busy }: Account) {
  return <Stack gap={1} align="center" className="join-account">
    {email && <Text as="p" tone="muted">You’re signed in as <bdi>{email}</bdi></Text>}
    <Button kind="ghost" disabled={busy} onClick={onChangeEmail}>Use another email</Button>
  </Stack>
}

function description({ inviter, workspace, role }: Invitation) {
  const article = role === 'Admin' ? 'an' : 'a'
  return inviter ? `${inviter} invited you as ${article} ${role}.` : `You’re invited to ${workspace} as ${article} ${role}.`
}

function problem(name: string) {
  if (!name) return 'Enter your name.'
  if (name.includes('@')) return 'Use a name without @.'
  return name.length > 64 ? 'Use a name of 64 characters or fewer.' : ''
}

export function Join({ inbox, answer, leave, onCreate, onExpired, email, onChangeEmail }: Props) {
  const [items, setItems] = useState(inbox.invitations)
  const [selected, select] = useState(items.length === 1 ? items[0] : undefined)
  const [name, setName] = useState(inbox.name ?? '')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState<'join' | 'decline' | null>(null)
  const sending = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLElement>(null)
  useLayoutEffect(() => { (input.current ?? heading.current)?.focus() }, [selected, error])
  const choose = (item?: Invitation, message = '') => {
    select(item)
    setName(inbox.name ?? '')
    setError('')
    setNotice(message)
  }
  const respond = async (accept: boolean) => {
    if (sending.current || !selected) return
    const cleaned = name.trim().replace(/\s+/g, ' ')
    const issue = accept && problem(cleaned)
    if (issue) {
      setError(issue)
      input.current?.focus()
      return
    }
    sending.current = true
    setBusy(accept ? 'join' : 'decline')
    setNotice('')
    setError('')
    const result = await answer(selected.id, accept ? { accept, name: cleaned } : { accept })
    if (result.status === 'accepted') return leave(workspaceAddress(result.slug))
    if (result.status === 'expired') return onExpired?.()
    sending.current = false
    setBusy(null)
    if (result.status === 'invalid') return setError(result.message)
    if (result.status === 'failed') {
      setNotice('Couldn’t answer. Try again.')
      input.current?.focus()
      return
    }
    const next = items.filter(item => item.id !== selected.id)
    const message = result.status === 'ended' ? 'This invitation is no longer open. Ask for a new one.' : ''
    if (!next.length && onCreate) return onCreate(message)
    setItems(next)
    choose(next[0], message)
  }
  const size = onCreate ? 'lg' : 'md'
  return <Stack gap={4} fullWidth className="join-form">
    {notice && <Text role="alert" tone="error">{notice}</Text>}
    <Stack gap={2}>
      <Text as="h1" variant="title" tone="heading" tabIndex={-1} ref={heading}>{selected ? `Join ${selected.workspace}` : items.length ? 'Invitations' : 'No invitations'}</Text>
      {selected && <Text as="p" size="md" tone="muted">{description(selected)}</Text>}
    </Stack>
    {selected ? <Stack as="form" gap={3} noValidate onSubmit={event => { event.preventDefault(); void respond(true) }}>
      <Field error={error}>
        <Input size={size} pill={!!onCreate} ref={input} name="name" autoComplete="name" aria-label="Your name" placeholder="Your name"
          readOnly={!!busy} value={name} onChange={event => { setName(event.target.value); setError('') }} />
      </Field>
      <Button kind="primary" size={size} type="submit" disabled={!!busy} loading={busy === 'join'}>{busy === 'join' ? 'Joining…' : 'Join'}</Button>
      <Button size={size} disabled={!!busy} loading={busy === 'decline'} onClick={() => void respond(false)}>{busy === 'decline' ? 'Declining…' : 'Decline'}</Button>
      {items.length > 1 && <Button kind="ghost" disabled={!!busy} onClick={() => choose()}>All invitations</Button>}
    </Stack> : items.map(item => <Button key={item.id} className="join-choice" onClick={() => choose(item)}>
      <Stack as="span" gap={1}><bdi>{item.workspace}</bdi><Text tone="muted">{description(item)}</Text></Stack>
    </Button>)}
    {onCreate && <Button kind="ghost" disabled={!!busy} onClick={() => onCreate('')}>Create your own workspace instead</Button>}
    <SignedInAs email={email} onChangeEmail={onChangeEmail} busy={!!busy} />
  </Stack>
}
