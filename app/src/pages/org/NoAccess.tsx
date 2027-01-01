import { useState } from 'react'
import type { Person } from '../../../../shared/index.ts'
import { Input, Button, Icon, Avatar, toast, Panel, Crumbs } from '../../design-system/index.ts'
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
      <div className="ocenter">
        <div style={{ width: 'min(100%, 380px)', margin: '0 auto' }}>
          <Icon name="orgShieldLg" style={{ color: 'var(--muted)' }} />
          <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--heading)', marginTop: 18, lineHeight: '20px' }}>{sent ? 'Access requested' : 'You need access'}</h2>
          <p style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)', marginTop: 9, lineHeight: '16px' }}>
            {sent ? 'You’ll get an email when the owner replies.' : `Ask the owner to share ${what}.`}
          </p>
          {(person || !isBeside) && <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 30, fontSize: 13, fontWeight: 500, color: 'var(--heading)' }}>
            <Avatar person={person} size={24} />
            <span>{person?.name}, owner</span>
            {sent && <span style={{ marginLeft: 'auto', fontWeight: 400, color: 'var(--muted)' }}>Today at {sent.at}</span>}
          </div>}
          {asks && !sent && (
            <Input style={{ marginTop: 16 }}
              value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note (optional)" aria-label="Add a note"
              onKeyDown={e => { if (e.key === 'Enter') request() }} />
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: sent ? 28 : 20 }}>
            {sent ? (
              <>
                <Button kind="primary" onClick={() => navigate('/documents')}>Back to documents</Button>
                <Button onClick={withdraw}>Withdraw request</Button>
              </>
            ) : (
              <>
                {asks && <Button kind="primary" onClick={request}>Request access</Button>}
                <Button onClick={() => navigate('/issues')}>Back to issues</Button>
              </>
            )}
          </div>
        </div>
      </div>
    </Panel>
  )
}
