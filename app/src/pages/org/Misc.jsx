import { useMemo, useState } from 'react'
import { Dialog, openDialog, Button, EmptyState, Icon, Panel, Crumbs } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { useAutoFocus } from './common.jsx'
import { useStore } from '../../lib/store.js'

const GROUPS = [
  { title: 'Navigate', items: [
    ['Command menu', ['⌘', 'K']], ['Search', ['/']], ['Go to Inbox', ['G', 'then', 'I']],
    ['Go to My issues', ['G', 'then', 'M']], ['Go to Reviews', ['G', 'then', 'R']], ['Show shortcuts', ['?']],
  ] },
  { title: 'Issues', items: [
    ['New issue', ['C']], ['Change status', ['S']], ['Assign owner', ['A']],
    ['Set due date', ['D']], ['Filter', ['F']], ['Select row', ['X']],
  ] },
  { title: 'Reviews', items: [
    ['Open review', ['↵']], ['Edit draft', ['E']], ['Ask for changes', ['R']],
    ['Ask Legan', ['J']], ['Next review', ['↓']], ['Previous review', ['↑']],
  ] },
]

function Keys({ keys }) {
  return (
    <span className="k">
      {keys.map((k, i) => k === 'then' ? <span key={i} className="then">then</span> : <span key={i} className="kk">{k}</span>)}
    </span>
  )
}

function Shortcuts({ close }) {
  const [q, setQ] = useState('')
  const focus = useAutoFocus()
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return GROUPS
    return GROUPS.map(g => ({ ...g, items: g.items.filter(([label, keys]) => label.toLowerCase().includes(t) || keys.join(' ').toLowerCase() === t) })).filter(g => g.items.length)
  }, [q])
  return (
    <Dialog onClose={close} width={760} top={203} label="Keyboard shortcuts">
      <div style={{ padding: '24px 24px 0', position: 'relative' }}>
        <h2 style={{ fontSize: 18, fontWeight: 600, lineHeight: '21px', letterSpacing: '-.005em' }}>Keyboard shortcuts</h2>
        <button className="icon-btn sm" aria-label="Close" onClick={close} style={{ position: 'absolute', right: 20, top: 22 }}><Icon name="close" /></button>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, height: 32, padding: '0 14px', borderRadius: 9999, background: '#fff', boxShadow: 'inset 0 0 0 .5px var(--field)', marginTop: 17 }}>
          <Icon name="search" size={14} style={{ color: 'var(--muted)' }} />
          <input ref={focus} value={q} onChange={e => setQ(e.target.value)} placeholder="Search shortcuts" aria-label="Search shortcuts" style={{ flex: 1, fontSize: 13 }} />
        </label>
        <div style={{ marginTop: 30, minHeight: 282 }}>
          {groups.length === 0 && <div style={{ fontSize: 13, color: 'var(--muted)', padding: '8px 0' }}>No shortcuts match “{q}”.</div>}
          <div className="okeys">
            {groups.map(g => (
              <div key={g.title}>
                <h4>{g.title}</h4>
                {g.items.map(([label, keys]) => <div key={label} className="okey"><span>{label}</span><Keys keys={keys} /></div>)}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div style={{ borderTop: '.5px solid var(--rule)', margin: '24px 0 0', padding: '24px', fontSize: 13, fontWeight: 500, color: 'var(--muted)', lineHeight: '16px' }}>
        No shortcut sends mail. Choose Approve and send.
      </div>
    </Dialog>
  )
}

let shortcutsOpen = false
export function showShortcuts() {
  if (shortcutsOpen) return
  shortcutsOpen = true
  openDialog(close => <Shortcuts close={() => { shortcutsOpen = false; close() }} />)
}

const issueRe = /^\/issue\/([A-Za-z]+)-(\d+)$/

export function NotFound({ path = '' }) {
  const teams = useStore(s => s.teams)
  const m = issueRe.exec(path)
  const team = m && teams.find(t => t.key === m[1].toUpperCase())
  const ref = m ? `${m[1].toUpperCase()}-${m[2]}` : path.replace(/^\//, '') || 'this page'
  const workspace = useStore(s => s.workspace)
  const crumbs = m
    ? [{ label: team?.name || 'Issues', to: team ? '/team/' + team.id : '/issues' }, { label: ref }]
    : [{ label: 'Home', to: '/issues' }, { label: ref }]
  return (
    <Panel title={<Crumbs items={crumbs} />}>
      <EmptyState icon="search" title={m ? 'Issue not found' : 'Page not found'} text={`Check the link for ${ref} or search ${workspace.name}.`}>
        <Button kind="primary" onClick={() => navigate('/search')}>Search issues</Button>
        <Button onClick={() => navigate('/issues')}>Go to My issues</Button>
      </EmptyState>
    </Panel>
  )
}
