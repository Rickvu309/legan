import { useState } from 'react'
import type { Person } from '../../../../shared/index.ts'
import { Input, Button, Icon, Avatar, toast, Panel, Crumbs, Inline, Stack, Text, Field } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { besideOthers, may } from '../../lib/rights/rights.ts'
import { useStore, update } from '../../lib/store.ts'
import { nowLabel } from './common.tsx'

export function NoAccess({ docId, docTitle = 'this document', owner, team }: { docId?: string; docTitle?: string; owner?: string | Person | null; team?: string | undefined }) {
  const people = useStore(s => s.people)
  const requests = useStore(s => s.accessRequests) || {}
  const isBeside = useStore(besideOthers)
  const named = typeof owner === 'object' && owner ? owner : people.find(p => p.id === owner)
  const person = named || (isBeside ? undefined : people.find(p => p.id === 'hp') || people[0])
  const [note, setNote] = useState('')
  const requestKey = docId || docTitle
  const asks = useStore(s => may('accessRequests', 'create', s))
  const sent = asks ? requests[requestKey] : undefined

  const request = () => {
    update(s => ({ accessRequests: { ...s.accessRequests, [requestKey]: { at: nowLabel(), note: note.trim() } } }))
  }
  const withdraw = () => {
    update(s => {
      const next = { ...s.accessRequests }
      delete next[requestKey]
      return { accessRequests: next }
    })
    setNote('')
    toast('Request withdrawn')
  }

  const crumbs = team
    ? [{ label: team, to: '/documents' }, { label: 'Documents', to: '/documents' }]
    : [{ label: 'Documents', to: '/documents' }, { label: docTitle }]
  const what = team ? `this ${team} document` : docTitle === 'this document' ? 'this document' : `“${docTitle}”`

  return (
    <Panel title={<Crumbs items={crumbs} />}>
      <Stack className="ocenter" gap={5} padding={5}>
        <Stack>
          <Icon name="orgShieldLg" color="var(--muted)" />
          <Text as="h2" variant="section">{sent ? 'Access requested' : 'You need access'}</Text>
          <Text as="p" tone="muted">{sent ? 'Your request is waiting for the owner’s reply.' : `Ask the owner to share ${what}.`}</Text>
        </Stack>
        {person && <Inline wrap justify="between">
          <Inline>
            <Avatar person={person} size={24} />
            <Text tone="heading">{person.name}, owner</Text>
          </Inline>
          {sent && <Text tone="muted">Today at {sent.at}</Text>}
        </Inline>}
        {asks && !sent && <Field label="Add a note (optional)">
          <Input value={note} onChange={e => setNote(e.target.value)} aria-label="Add a note"
            onKeyDown={e => { if (e.key === 'Enter') request() }} />
        </Field>}
        <Inline wrap>
          {sent ? <>
            <Button kind="primary" onClick={() => navigate('/documents')}>Back to documents</Button>
            <Button kind="ghost" onClick={withdraw}>Withdraw request</Button>
          </> : <>
            {asks && <Button kind="primary" onClick={request}>Request access</Button>}
            <Button kind={asks ? 'ghost' : 'secondary'} onClick={() => navigate('/issues')}>Back to issues</Button>
          </>}
        </Inline>
      </Stack>
    </Panel>
  )
}
