import { useEffect, useState, type ComponentProps } from 'react'
import type { NotificationSettings, PreferenceSettings, WorkspaceSettings } from '../../../../shared/index.ts'
import { useStore, update, patch, changeWorkspace } from '../../lib/store.ts'
import { navigate } from '../../lib/router.ts'
import { saveWorkspace } from '../../lib/remote/index.ts'
import { AVATAR_COLORS, ColorSwatches, Input, Button, Avatar, Badge, WorkspaceAvatar, Select, Toggle, SettingsSection, SettingsCard, SettingsRow, Dialog, Popover, usePopover, openDialog, toast } from '../../design-system/index.ts'
import { HOME_VIEWS } from '../../shell/sidebarItems.ts'
import { available, hiddenPath } from '../../lib/available.ts'
import { may } from '../../lib/rights/rights.ts'
import { shownHost } from '../../lib/mode.ts'
import { openCustomize } from '../org/Sidebar.tsx'
import { personRole } from '../../lib/teamState.ts'
import { Go, Page, TextField, Val, setIn, initialsOf } from './kit.tsx'
import { Sessions } from './sessions.tsx'
import { workspaceZone } from './workspaceZone.ts'
import { MOVED } from './oldAddress.ts'
import { profileUsername } from './profileName.ts'

function useMe() {
  const people = useStore(s => s.people)
  const meId = useStore(s => s.session.me)
  return people.find(p => p.id === meId) || people[0]!
}

type Refusal = { message: string; suggestion?: string | null | undefined }
type PreferenceChoice = 'home' | 'names' | 'weekStart' | 'timeFormat' | 'language'

const asDigest = (v: string) => v as NotificationSettings['digest']
const asTheme = (v: string) => v as PreferenceSettings['theme']

const opts = (list: readonly string[]) => list.map(v => ({ value: v, label: v }))

export function Account() {
  const me = useMe()
  const shared = useStore(s => s.workspaceInvites !== undefined && available('roles', s))
  const ws = useStore(s => s.workspace)
  const teams = useStore(s => s.teams)
  const username = useStore(s => s.settings.username)
  const pop = usePopover<HTMLButtonElement>()
  const myTeams = teams.filter(t => t.members?.includes(me.id) && !t.archived).map(t => t.name)
  const uname = profileUsername(me, username?.[me.id])

  const rename = (name: string) => {
    const parts = name.trim().split(/\s+/)
    patch('people', me.id, { name: name.trim(), first: parts[parts.length - 1]!, initials: initialsOf(name) })
    toast('Name updated')
  }

  return (
    <Page title="Profile">
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Profile picture" control={<>
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button ref={pop.ref} type="button" className="s-avatar-btn" onClick={pop.toggle} aria-expanded={pop.open}>
              <span className="s-avatar-face" aria-hidden="true"><Avatar person={me} size={32} /></span>
              <span className="sr-only">Change avatar color</span>
            </button>
            {pop.open && (
              <Popover anchor={pop.anchor} onClose={pop.close} align="end" width={216}>
                <div className="menu-label">Avatar color</div>
                <ColorSwatches autoFocus className="s-pad" label="Avatar color" colors={AVATAR_COLORS} value={me.color}
                  onChange={color => patch('people', me.id, { color })} onCommit={pop.close} />
              </Popover>
            )}
          </>} />
          <SettingsRow label="Email" control={<span className="s-strongval">{me.email}</span>} />
          <SettingsRow label="Full name" control={
            <TextField width={180} value={me.name} label="Full name" onCommit={rename} normalize={v => v.trim()} validate={v => !v ? 'Enter your name' : ''} />
          } />
          <SettingsRow label="Username" description="One word, like a nickname or first name" control={
            <TextField width={180} value={uname} label="Username" normalize={v => v.trim().toLowerCase()}
              validate={v => !/^[a-z0-9._-]{2,}$/.test(v) ? 'Use at least 2 letters or numbers' : ''}
              onCommit={v => { patch('people', me.id, { username: v }); toast('Username updated') }} />
          } />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Workspace access">
        <SettingsCard>
          <SettingsRow label={ws.name} description={myTeams.join(', ') || 'No teams yet'} control={<Badge tone={me.role === 'Admin' ? 'accent' : 'neutral'}>{personRole(me, shared)}</Badge>} />
        </SettingsCard>
      </SettingsSection>

      <Sessions />
    </Page>
  )
}

export function Notifications() {
  const n = useStore(s => s.settings.notifications)
  const set = <K extends keyof NotificationSettings>(k: K, v: NotificationSettings[K]) => setIn('notifications', { [k]: v })
  const T = (k: Exclude<keyof NotificationSettings, 'digest'>, label: string, help: string) => <SettingsRow key={k} label={label} description={help} control={<Toggle checked={n[k]} onChange={v => set(k, v)} label={label} />} />
  return (
    <Page title="Notifications">
      <SettingsSection title="Drafts and agents" description="Choose what reaches you when an agent needs you">
        <SettingsCard>
          {T('draftReady', 'Draft ready for review', 'A draft is waiting for your approval.')}
          {T('agentInput', 'Agent needs input', 'An agent stopped to ask you a question.')}
          {available('localSettings') && T('connectionLost', 'Connection lost', 'A paused draft needs you to sign in again.')}
          {available('localSettings') && T('emailSent', 'Email sent', 'When Gmail accepts an approved message.')}
          {available('conversation') && <SettingsRow label="Notices from Legan" description="Choose what Legan writes to you about, when and where." to="/bot?open=settings"><Val>Bot settings</Val><Go /></SettingsRow>}
        </SettingsCard>
      </SettingsSection>
      {available('localSettings') && <>
        <SettingsSection title="Issues">
          <SettingsCard>
            {T('assigned', 'Assigned to me', 'When a teammate gives you an issue.')}
            {T('mentions', 'Mentions', 'When someone mentions you in a comment.')}
          </SettingsCard>
        </SettingsSection>
        <SettingsSection title="Email">
          <SettingsCard>
            <SettingsRow label="Digest" description="Unread updates in one email." control={
              <Select variant="field" align="end" value={n.digest} options={opts(['Off', 'Daily', 'Weekly'])} onChange={v => set('digest', asDigest(v))} ariaLabel="Digest" width={160} />
            } />
          </SettingsCard>
        </SettingsSection>
      </>}
    </Page>
  )
}

const Pick = (props: ComponentProps<typeof Select>) => <Select variant="field" align="end" width={200} {...props} />

function TextLeftBehind() {
  const here = shownHost()
  const old = MOVED ? here.replace(new RegExp(`^${MOVED.to}\\.`), `${MOVED.from}.`) : here
  if (old === here) return null
  return <p className="s-note">Missing text you didn’t send? <a className="s-learn" href={`//${old}/app/unsent`}>See it at the old address</a></p>
}

export function Preferences() {
  const p = useStore(s => s.settings.preferences)
  const set = (k: PreferenceChoice | 'sourcesBeside', v: string | boolean) => setIn('preferences', { [k]: v })
  const S = (k: PreferenceChoice, label: string, options: readonly string[], help: string) => (
    <SettingsRow key={k} label={label} description={help} control={<Pick value={p[k]} options={opts(options)} onChange={v => set(k, v)} ariaLabel={label} />} />
  )
  return (
    <Page title="Preferences">
      <SettingsSection>
        <SettingsCard>
          {S('home', 'Default home view', Object.keys(HOME_VIEWS).filter(view => !hiddenPath(HOME_VIEWS[view]!)), 'Select which view to display when launching Legan')}
          {S('names', 'Display names', ['Full name', 'First name'], 'Select how names are displayed in the Legan interface')}
          {S('weekStart', 'First day of the week', ['Monday', 'Sunday', 'Saturday'], 'Used for date pickers')}
          {S('timeFormat', 'Time format', ['12-hour', '24-hour'], 'Used for issue activity, due dates and audit entries')}
          {S('language', 'Language', ['English', 'Tiếng Việt'], 'Used for main navigation and Inbox controls')}
        </SettingsCard>
      </SettingsSection>
      {available('reviews') && (
        <SettingsSection title="Review">
          <SettingsCard>
            <SettingsRow label="Show sources beside drafts" description="Keep linked items open while you review" control={
              <Toggle checked={p.sourcesBeside} onChange={v => set('sourcesBeside', v)} label="Show sources beside drafts" />
            } />
          </SettingsCard>
        </SettingsSection>
      )}
      <TextLeftBehind />
    </Page>
  )
}

const ThemeChip = ({ theme }: { theme: string }) => <span className={'s-theme-chip is-' + theme.toLowerCase()} data-theme={theme === 'Dark' ? 'dark' : undefined} aria-hidden="true"><i /></span>
const THEMES = ['System', 'Light', 'Dark'].map(value => ({ value, label: value, iconNode: <ThemeChip theme={value} /> }))

export function Appearance() {
  const { theme, pointerCursors } = useStore(s => s.settings.preferences)
  return (
    <Page title="Appearance">
      <SettingsSection title="Interface and theme">
        <SettingsCard>
          <SettingsRow label="App sidebar" description="Customize sidebar item visibility and ordering"
            control={<Button onClick={openCustomize}>Customize</Button>} />
          <SettingsRow label="Use pointer cursors" description="Change the cursor to a pointer when hovering over any interactive elements"
            control={<Toggle checked={!!pointerCursors} onChange={v => setIn('preferences', { pointerCursors: v })} label="Use pointer cursors" />} />
        </SettingsCard>
        <SettingsCard>
          <SettingsRow label="Interface theme" description="Select or customize your interface color scheme" control={
            <Pick value={theme} options={THEMES} onChange={v => setIn('preferences', { theme: asTheme(v) })} ariaLabel="Interface theme" />
          } />
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ZONES = ['Ho Chi Minh City (GMT+7)', 'Bangkok (GMT+7)', 'Singapore (GMT+8)', 'Tokyo (GMT+9)', 'Sydney (GMT+11)', 'London (GMT+0)', 'Berlin (GMT+1)', 'New York (GMT-5)', 'Los Angeles (GMT-8)']

async function saveOnServer(changes: Parameters<typeof saveWorkspace>[0]): Promise<Refusal | null> {
  const out = await saveWorkspace(changes)
  return out.ok ? null : { message: out.message || 'Couldn’t save the workspace. Try again.', suggestion: out.suggestion }
}

async function renameWorkspace(name: string): Promise<Refusal | void> {
  if (!available('localWorkspace')) {
    const refusal = await saveOnServer({ name })
    if (refusal) return refusal
  } else update(s => ({ workspace: { ...s.workspace, name, initials: initialsOf(name) } }))
  toast('Workspace renamed')
}

async function moveWorkspace(slug: string): Promise<Refusal | void> {
  if (!available('localWorkspace')) {
    const refusal = await saveOnServer({ slug })
    if (refusal) return refusal
  } else update(s => ({ workspace: { ...s.workspace, slug } }))
  toast('Workspace URL updated')
}

function WorkspaceTimeZone() {
  const workspace = useStore(s => s.settings.workspace)
  const [zones] = useState(() => Intl.supportedValuesOf('timeZone'))
  const chooses = useStore(s => may('region', 'change', s))
  const { description, ...picker } = workspaceZone(workspace, zones, setIn)
  return (
    <SettingsSection>
      <SettingsCard>
        <SettingsRow label="Time zone" description={description} control={!chooses ? picker.value.replaceAll('_', ' ') :
          <Pick {...picker} ariaLabel="Time zone" search searchPlaceholder="Search time zones" width={240} />
        } />
      </SettingsCard>
    </SettingsSection>
  )
}

export function Workspace({ openDelete, local = available('localSettings') }: { openDelete: boolean; local?: boolean }) {
  const ws = useStore(s => s.workspace)
  const w = useStore(s => s.settings.workspace)
  const names = useStore(s => may('workspace', 'change', s))
  const chooses = useStore(s => may('region', 'change', s))
  const set = (k: keyof WorkspaceSettings, v: string) => setIn('workspace', { [k]: v })

  useEffect(() => { if (openDelete) { navigate('/settings/workspace', { replace: true }); openDeleteDialog() } }, [openDelete])

  return (
    <Page title="Workspace">
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Logo" description="Recommended size is 256x256px" control={<WorkspaceAvatar size={32} label={ws.initials} color={ws.color} />} />
          <SettingsRow label="Name" control={!names ? ws.name :
            <TextField value={ws.name} label="Workspace name" normalize={v => v.trim()} validate={v => !v ? 'Enter a workspace name' : ''}
              onCommit={renameWorkspace} />
          } />
          <SettingsRow label="URL" control={!names ? `${shownHost()}/${ws.slug}` :
            <TextField value={ws.slug} label="Workspace URL" prefix={`${shownHost()}/`} normalize={v => v.trim().toLowerCase()}
              validate={v => !/^[a-z0-9-]{3,}$/.test(v) ? 'Use 3 or more lowercase letters, numbers or hyphens' : ''}
              onCommit={moveWorkspace} />
          } />
        </SettingsCard>
      </SettingsSection>

      {local ? (
        <SettingsSection size="sm" title="Time & region">
          <SettingsCard>
            <SettingsRow label="First month of the fiscal year" description="Used when grouping projects and issues quarterly, half-yearly, and yearly" control={!chooses ? w.fiscalMonth :
              <Pick value={w.fiscalMonth} options={opts(MONTHS)} onChange={v => set('fiscalMonth', v)} ariaLabel="First month of the fiscal year" width={180} />
            } />
            <SettingsRow label="Time zone" description="Default for due dates and reminders." control={!chooses ? w.timeZone :
              <Pick value={w.timeZone} options={opts(ZONES)} onChange={v => set('timeZone', v)} ariaLabel="Time zone" search searchPlaceholder="Search time zones" width={240} />
            } />
            <SettingsRow label="Region" description="Set when a workspace is created and cannot be changed." control={w.region} />
          </SettingsCard>
        </SettingsSection>
      ) : <WorkspaceTimeZone />}

      {local && available('billing') && (
        <SettingsSection size="sm" title="Member onboarding">
          <SettingsCard>
            <SettingsRow label="Welcome message" locked />
            <SettingsRow label="Announcements" locked />
            <SettingsRow label="Default home view" locked />
          </SettingsCard>
        </SettingsSection>
      )}

      {local && available('localWorkspace') && (
        <SettingsSection size="sm" title="Danger zone">
          <SettingsCard>
            <SettingsRow label="Delete workspace" description="Permanently removes issues, documents, drafts and connections." control={
              <Button kind="danger" onClick={openDeleteDialog}>Delete workspace</Button>
            } />
          </SettingsCard>
        </SettingsSection>
      )}
    </Page>
  )
}

function DeleteWorkspace({ close }: { close: () => void }) {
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
