import { useEffect, useState } from 'react'
import { useStore, update, patch, changeWorkspace } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { AVATAR_COLORS, ColorSwatches, Input, Button, Avatar, Badge, WorkspaceAvatar, Select, Toggle, SettingsSection, SettingsCard, SettingsRow, Dialog, Popover, usePopover, openDialog, toast } from '../../design-system'
import { HOME_VIEWS } from '../../shell/sidebarItems.js'
import { openCustomize } from '../org/Sidebar.jsx'
import { Page, TextField, setIn, initialsOf } from './kit.jsx'

function useMe() {
  const people = useStore(s => s.people)
  const meId = useStore(s => s.session.me)
  return people.find(p => p.id === meId) || people[0]
}

const opts = list => list.map(v => ({ value: v, label: v }))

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
    <Page title="Profile" sub={`Manage how you appear in ${ws.name}.`}>
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Profile picture" description="Shown next to your name." control={<>
            <Avatar person={me} size={24} />
            <Button ref={pop.ref} onClick={pop.toggle} aria-expanded={pop.open}>Change</Button>
            {pop.open && (
              <Popover anchor={pop.anchor} onClose={pop.close} align="end" width={216}>
                <div className="menu-label">Avatar color</div>
                <ColorSwatches autoFocus className="s-pad" label="Avatar color" colors={AVATAR_COLORS} value={me.color}
                  onChange={color => patch('people', me.id, { color })} onCommit={pop.close} />
              </Popover>
            )}
          </>} />
          <SettingsRow label="Email" description="Used to sign in and receive approvals." control={me.email} />
          <SettingsRow label="Full name" control={
            <TextField value={me.name} label="Full name" onCommit={rename} normalize={v => v.trim()} validate={v => !v ? 'Enter your name' : ''} />
          } />
          <SettingsRow label="Username" description="One word, like your first name or nickname." control={
            <TextField value={uname} label="Username" normalize={v => v.trim().toLowerCase()}
              validate={v => !/^[a-z0-9._-]{2,}$/.test(v) ? 'Use at least 2 letters or numbers' : ''}
              onCommit={v => { patch('people', me.id, { username: v }); toast('Username updated') }} />
          } />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Workspace access">
        <SettingsCard>
          <SettingsRow label={ws.name} description={myTeams.join(', ') || 'No teams yet'} control={<Badge tone={me.role === 'Admin' ? 'accent' : 'neutral'}>{me.role}</Badge>} />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Sessions" description="Devices signed in to your account.">
        <SettingsCard>
          {sessions.map(s => (
            <SettingsRow key={s.id} label={`${s.device} in ${s.place}`} description={s.note} control={s.current
              ? 'Current session'
              : <Button onClick={() => { update(st => ({ sessions: st.sessions.filter(x => x.id !== s.id) })); toast('Signed out of ' + s.device) }}>Sign out</Button>} />
          ))}
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

export function Notifications() {
  const n = useStore(s => s.settings.notifications)
  const set = (k, v) => setIn('notifications', { [k]: v })
  const T = (k, label, help) => <SettingsRow key={k} label={label} description={help} control={<Toggle checked={n[k]} onChange={v => set(k, v)} label={label} />} />
  return (
    <Page title="Notifications" sub="Choose what reaches you on desktop and by email.">
      <SettingsSection title="Drafts and agents">
        <SettingsCard>
          {T('draftReady', 'Draft ready for review', 'A draft is waiting for your approval.')}
          {T('agentInput', 'Agent needs input', 'An agent stopped to ask you a question.')}
          {T('connectionLost', 'Connection lost', 'A paused draft needs you to sign in again.')}
          {T('emailSent', 'Email sent', 'When Gmail accepts an approved message.')}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Issues">
        <SettingsCard>
          {T('assigned', 'Assigned to me', 'When a teammate gives you an issue.')}
          {T('mentions', 'Mentions', 'When someone mentions you in a comment.')}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Email">
        <SettingsCard>
          <SettingsRow label="Digest" description="Unread updates in one email." control={
            <Select value={n.digest} options={opts(['Off', 'Daily', 'Weekly'])} onChange={v => set('digest', v)} ariaLabel="Digest" width={160} />
          } />
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

export function Preferences() {
  const p = useStore(s => s.settings.preferences)
  const set = (k, v) => setIn('preferences', { [k]: v })
  const S = (k, label, options, help) => (
    <SettingsRow key={k} label={label} description={help} control={<Select value={p[k]} options={opts(options)} onChange={v => set(k, v)} ariaLabel={label} width={180} />} />
  )
  return (
    <Page title="Preferences" sub="Personal settings. They don’t affect other members.">
      <SettingsSection title="General">
        <SettingsCard>
          {S('home', 'Default home view', Object.keys(HOME_VIEWS), 'Where you land when you open Legan.')}
          {S('names', 'Display names', ['Full name', 'First name'], 'How people are named across the app.')}
          {S('weekStart', 'First day of the week', ['Monday', 'Sunday', 'Saturday'], 'Used in date pickers and calendars.')}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Interface and theme">
        <SettingsCard>
          <SettingsRow label="App sidebar" description="Choose which items show in the sidebar and in what order."
            control={<Button kind="ghost" onClick={openCustomize}>Customize</Button>} />
          {S('language', 'Language', ['English', 'Tiếng Việt'], 'Main navigation and Inbox controls.')}
          {S('timeFormat', 'Time format', ['12-hour', '24-hour'], 'Issue activity, due dates and audit entries.')}
        </SettingsCard>
        <SettingsCard>
          {S('theme', 'Interface theme', ['System', 'Light', 'Dark'], 'Match your system or pick a theme.')}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Review">
        <SettingsCard>
          <SettingsRow label="Show sources beside drafts" description="Keep linked items open while you review." control={
            <Toggle checked={p.sourcesBeside} onChange={v => set('sourcesBeside', v)} label="Show sources beside drafts" />
          } />
        </SettingsCard>
      </SettingsSection>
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
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Logo" description="Recommended size is 256x256px" control={<WorkspaceAvatar size={32} label={ws.initials} />} />
          <SettingsRow label="Name" control={
            <TextField value={ws.name} label="Workspace name" normalize={v => v.trim()} validate={v => !v ? 'Enter a workspace name' : ''}
              onCommit={v => { update(s => ({ workspace: { ...s.workspace, name: v, initials: initialsOf(v) } })); toast('Workspace renamed') }} />
          } />
          <SettingsRow label="URL" control={
            <TextField value={ws.slug} label="Workspace URL" prefix="legan.app/" normalize={v => v.trim().toLowerCase()}
              validate={v => !/^[a-z0-9-]{3,}$/.test(v) ? 'Use 3 or more lowercase letters, numbers or hyphens' : ''}
              onCommit={v => { update(s => ({ workspace: { ...s.workspace, slug: v } })); toast('Workspace URL updated') }} />
          } />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Time & region">
        <SettingsCard>
          <SettingsRow label="First month of the fiscal year" description="Used when grouping projects and issues quarterly, half-yearly, and yearly" control={
            <Select value={w.fiscalMonth} options={opts(MONTHS)} onChange={v => set('fiscalMonth', v)} ariaLabel="First month of the fiscal year" width={180} />
          } />
          <SettingsRow label="Time zone" description="Default for due dates and reminders." control={
            <Select value={w.timeZone} options={opts(ZONES)} onChange={v => set('timeZone', v)} ariaLabel="Time zone" search searchPlaceholder="Search time zones" width={240} />
          } />
          <SettingsRow label="Region" description="Set when a workspace is created and cannot be changed." control={w.region} />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Member onboarding">
        <SettingsCard>
          <SettingsRow label="Welcome message" locked />
          <SettingsRow label="Announcements" locked />
          <SettingsRow label="Default home view" locked />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Danger zone">
        <SettingsCard>
          <SettingsRow label="Delete workspace" description="Permanently removes issues, documents, drafts and connections." control={
            <Button kind="danger" onClick={openDeleteDialog}>Delete workspace</Button>
          } />
        </SettingsCard>
      </SettingsSection>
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
    changeWorkspace(null, { discardCurrent: true })
    navigate('/login', { replace: true })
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
        <Input autoFocus style={{ height: 32 }} placeholder="Workspace name" value={text} aria-label="Workspace name"
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); run() } }} spellCheck={false}
          />
        <div className="help">This action can’t be undone.</div>
      </div>
    </Dialog>
  )
}

function openDeleteDialog() { openDialog(close => <DeleteWorkspace close={close} />) }
