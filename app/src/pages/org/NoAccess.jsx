import { useState } from 'react'
import { Button, Icon, Avatar, toast, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useStore, update } from '../../lib/store.js'
import { nowLabel } from './common.jsx'

// Restricted document state (2.74, 2.75). owner: a person id or a person object. team: optional team name for the crumb.
export function NoAccess({ docTitle = 'this document', owner, team }) {
  const people = useStore(s => s.people)
  const requests = useStore(s => s.accessRequests) || {}
  const person = typeof owner === 'object' && owner ? owner : people.find(p => p.id === owner) || people.find(p => p.id === 'hp') || people[0]
  const [note, setNote] = useState('')
  const sent = requests[docTitle]

  const request = () => {
    update(s => ({ accessRequests: { ...(s.accessRequests || {}), [docTitle]: { at: nowLabel(), note: note.trim() } } }))
  }
  const withdraw = () => {
    update(s => {
      const next = { ...(s.accessRequests || {}) }
      delete next[docTitle]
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
        <div style={{ width: 380, margin: '0 auto', marginLeft: 'max(calc(50% - 190px), 0px)' }}>
          <Icon name="orgShieldLg" style={{ color: 'var(--muted)' }} />
          <h2 style={{ fontSize: 16, fontWeight: 600, color: 'var(--heading)', marginTop: 18, lineHeight: '20px' }}>{sent ? 'Access requested' : 'You need access'}</h2>
          <p style={{ fontSize: 13, fontWeight: 400, color: 'var(--muted)', marginTop: 9, lineHeight: '16px' }}>
            {sent ? 'We’ll email you when the owner replies.' : `Ask the owner to share ${what}.`}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 30, fontSize: 13, fontWeight: 500, color: 'var(--heading)' }}>
            <Avatar person={person} size={24} />
            <span>{person?.name}<span style={{ margin: '0 9px' }}>·</span>Owner</span>
            {sent && <span style={{ marginLeft: 'auto', fontWeight: 400, color: 'var(--muted)' }}>Today at {sent.at}</span>}
          </div>
          {!sent && (
            <input className="ofield" style={{ marginTop: 16, boxShadow: 'inset 0 0 0 1px var(--field)', background: '#fff', color: 'var(--heading)' }}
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
                <Button kind="primary" onClick={request}>Request access</Button>
                <Button onClick={() => navigate('/issues')}>Back to Home</Button>
              </>
            )}
          </div>
        </div>
      </div>
    </Panel>
  )
}
