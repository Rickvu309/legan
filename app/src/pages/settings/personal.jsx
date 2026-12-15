import { useEffect, useState } from 'react'
import { useStore, update, patch } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { Button, Avatar, Dialog, Popover, usePopover, openDialog, toast } from '../../design-system'
import { Page, Section, Card, Row, Go, Val, SToggle, Select, MenuRow, Field, setIn, initialsOf, logAudit, AutoInput } from './kit.jsx'

const AVATAR_COLORS = ['#647572', '#92653F', '#68628B', '#407087', '#43987C', '#BA6666', '#CD8654', '#7394B8', '#9C77C5', '#8A8F95']

function useMe() {
  const people = useStore(s => s.people)
  const meId = useStore(s => s.session.me)
  return people.find(p => p.id === meId) || people[0]
}

export function Account() {
  const me = useMe()
  const ws = useStore(s => s.workspace)
  const teams = useStore(s => s.teams)
  const username = useStore(s => s.settings.username)
  const sessions = useStore(s => s.sessions)
  const pop = usePopover()
  const myTeams = teams.filter(t => t.members.includes(me.id) && !t.archived).map(t => t.name)
  const uname = me.username ?? username?.[me.id] ?? me.email.split('@')[0]

  const rename = name => {
    const parts = name.trim().split(/\s+/)
    patch('people', me.id, { name: name.trim(), first: parts[parts.length - 1], initials: initialsOf(name) })
    toast('Name updated')
  }

  return (
    <Page title="Account" sub={`Manage how you appear in ${ws.name}.`}>
      <Section title="Profile">
        <Card>
          <Row label="Avatar" help="Shown next to your name.">
            <span style={{ marginRight: -2, display: 'inline-flex' }}><Avatar person={me} size={24} /></span>
            <Button ref={pop.ref} onClick={pop.toggle} aria-expanded={pop.open} style={{ width: 70 }}>Change</Button>
            {pop.open && (
              <Popover anchor={pop.anchor} onClose={pop.close} align="end" width={216}>
                <div className="menu-label">Avatar color</div>
                <div className="s-swatches" style={{ padding: '4px 14px 12px' }} role="radiogroup" aria-label="Avatar color">
                  {AVATAR_COLORS.map(c => (
                    <button key={c} className="s-swatch" role="radio" aria-checked={me.color === c} aria-label={c} style={{ background: c }}
                      onClick={() => { patch('people', me.id, { color: c }); pop.close() }} />
                  ))}
                </div>
              </Popover>
            )}
          </Row>
          <Row label="Email" help="Used to sign in and receive approvals."><Val>{me.email}</Val></Row>
          <Row label="Full name">
            <Field value={me.name} label="Full name" onCommit={rename} normalize={v => v.trim()} validate={v => !v ? 'Enter your name' : ''} />
          </Row>
          <Row label="Username">
            <Field value={uname} label="Username" normalize={v => v.trim().toLowerCase()}
              validate={v => !/^[a-z0-9._-]{2,}$/.test(v) ? 'Use at least 2 letters or numbers' : ''}
              onCommit={v => { patch('people', me.id, { username: v }); toast('Username updated') }} />
          </Row>
        </Card>
      </Section>

      <Section title="Workspace access">
        <Card>
          <Row label={ws.name} help={myTeams.join(', ') || 'No teams yet'}><span className="s-chip">{me.role}</span></Row>
        </Card>
      </Section>

      <Section title="Sessions">
        <Card>
          {sessions.map(s => (
            <Row key={s.id} label={<>{s.device}<span style={{ color: 'var(--muted)', margin: '0 11px' }}>·</span>{s.place}</>} help={s.note}>
              {s.current
                ? <Val>Active</Val>
                : <Button onClick={() => { update(st => ({ sessions: st.sessions.filter(x => x.id !== s.id) })); toast('Signed out of ' + s.device) }} style={{ width: 80 }}>Sign out</Button>}
            </Row>
          ))}
        </Card>
      </Section>
    </Page>
  )
}

export function Notifications() {
  const n = useStore(s => s.settings.notifications)
  const set = (k, v) => setIn('notifications', { [k]: v })
  const T = (k, label, help) => <Row label={label} help={help}><SToggle checked={n[k]} onChange={v => set(k, v)} label={label} /></Row>
  return (
    <Page title="Notifications" sub="Choose what reaches you on desktop and by email.">
      <Section title="Drafts and agents">
        <Card>
          {T('draftReady', 'Draft ready for review', 'A draft is waiting for your approval.')}
          {T('agentInput', 'Agent needs input', 'An agent stopped to ask you a question.')}
          {T('connectionLost', 'Connection lost', 'A paused draft needs you to sign in again.')}
          {T('emailSent', 'Email sent', 'When Gmail accepts an approved message.')}
        </Card>
      </Section>
      <Section title="Issues">
        <Card>
          {T('assigned', 'Assigned to me', 'When a teammate gives you an issue.')}
          {T('mentions', 'Mentions', 'When someone mentions you in a comment.')}
        </Card>
      </Section>
      <Section title="Email">
        <Card>
          <Row label="Digest" help="Unread updates in one email.">
            <Select value={n.digest} options={['Off', 'Daily', 'Weekly']} onChange={v => set('digest', v)} label="Digest" />
          </Row>
        </Card>
      </Section>
    </Page>
  )
}

export function Preferences() {
  const p = useStore(s => s.settings.preferences)
  const set = (k, v) => setIn('preferences', { [k]: v })
  const S = (k, label, options, help) => (
    <Row label={label} help={help} compact={!help}><Select value={p[k]} options={options} onChange={v => set(k, v)} label={label} /></Row>
  )
  return (
    <Page title="Preferences" sub="Personal settings. They don’t affect other members.">
      <Section title="General">
        <Card>
          {S('home', 'Default home view', ['Home', 'Inbox', 'Work', 'Reviews'])}
          {S('names', 'Display names', ['Full name', 'First name'])}
          {S('weekStart', 'First day of the week', ['Monday', 'Sunday', 'Saturday'])}
        </Card>
      </Section>
      <Section title="Interface">
        <Card>
          {S('theme', 'Theme', ['System', 'Light'])}
          {S('language', 'Language', ['English', 'Tiếng Việt'], 'Applies to menus and notifications.')}
          {S('timeFormat', 'Time format', ['12-hour', '24-hour'], 'Used in activity, reminders and due dates.')}
        </Card>
      </Section>
      <Section title="Review">
        <Card>
          <Row label="Show sources beside drafts" help="Keep linked items open while you review.">
            <SToggle checked={p.sourcesBeside} onChange={v => set('sourcesBeside', v)} label="Show sources beside drafts" />
          </Row>
        </Card>
      </Section>
    </Page>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ZONES = ['Ho Chi Minh City (GMT+7)', 'Bangkok (GMT+7)', 'Singapore (GMT+8)', 'Tokyo (GMT+9)', 'Sydney (GMT+11)', 'London (GMT+0)', 'Berlin (GMT+1)', 'New York (GMT-5)', 'Los Angeles (GMT-8)']

export function Workspace({ openDelete }) {
  const ws = useStore(s => s.workspace)
  const w = useStore(s => s.settings.workspace)
  const set = (k, v) => setIn('workspace', { [k]: v })

  useEffect(() => { if (openDelete) { navigate('/settings/workspace', { replace: true }); openDeleteDialog() } }, [openDelete]) // eslint-disable-line

  return (
    <Page title="Workspace">
      <Card>
        <Row label="Logo" help="Shown in the sidebar and on invitations."><span className="avatar ws" style={{ width: 32, height: 32, borderRadius: 8, fontSize: 12 }}>{ws.initials}</span></Row>
        <Row label="Name">
          <Field value={ws.name} label="Workspace name" normalize={v => v.trim()} validate={v => !v ? 'Enter a workspace name' : ''}
            onCommit={v => { update(s => ({ workspace: { ...s.workspace, name: v, initials: initialsOf(v) } })); toast('Workspace renamed') }} />
        </Row>
        <Row label="URL">
          <Field value={ws.slug} label="Workspace URL" prefix="legan.app/" normalize={v => v.trim().toLowerCase()}
            validate={v => !/^[a-z0-9-]{3,}$/.test(v) ? 'Use 3 or more lowercase letters, numbers or hyphens' : ''}
            onCommit={v => { update(s => ({ workspace: { ...s.workspace, slug: v } })); toast('Workspace URL updated') }} />
        </Row>
      </Card>

      <Section title="Time and region" style={{ marginTop: 37.6 }}>
        <Card>
          <Row label="First month of the fiscal year" help="Used for quarterly project and issue views.">
            <Select value={w.fiscalMonth} options={MONTHS} onChange={v => set('fiscalMonth', v)} label="First month of the fiscal year" />
          </Row>
          <MenuRow label="Time zone" help="Default for due dates and reminders." value={w.timeZone} width={240} search placeholder="Search time zones"
            items={ZONES.map(z => ({ id: z, label: z, checked: z === w.timeZone, onSelect: () => set('timeZone', z) }))} />
          <Row label="Data region" help="Set when the workspace was created. Can’t be changed."><Val>{w.region}</Val></Row>
        </Card>
      </Section>

      <Section title="Danger zone">
        <Card>
          <Row label="Delete workspace" help="Permanently removes issues, documents, drafts and connections.">
            <Button onClick={openDeleteDialog}>Delete…</Button>
          </Row>
        </Card>
      </Section>
    </Page>
  )
}

function DeleteWorkspace({ close }) {
  const ws = useStore(s => s.workspace)
  const people = useStore(s => s.people)
  const [text, setText] = useState('')
  const ok = text === ws.name
  const count = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][people.length] ?? people.length
  const run = () => {
    if (!ok) return
    close()
    update(s => ({ session: { ...s.session, signedIn: false } }))
    navigate('/login')
  }
  return (
    <Dialog onClose={close} width={540} title={`Delete ${ws.name}?`} className="s-dlg"
      footer={<>
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="danger" className="disabled-look" disabled={!ok} onClick={run}>Delete workspace</Button>
      </>}>
      <div className="dialog-body">
        This permanently deletes the workspace for all {count} member{people.length === 1 ? '' : 's'}, including its documents, issues, drafts and connections.
        <div className="fl">Type {ws.name} to confirm</div>
        <AutoInput className="s-input" style={{ height: 32 }} placeholder="Workspace name" value={text} aria-label="Workspace name"
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); run() } }} spellCheck={false}
          />
        <div className="help">This action can’t be undone.</div>
      </div>
    </Dialog>
  )
}

function openDeleteDialog() { openDialog(close => <DeleteWorkspace close={close} />) }
