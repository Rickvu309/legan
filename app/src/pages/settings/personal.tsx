import { useEffect, useState, type ComponentProps } from 'react'
import type { NotificationSettings, PreferenceSettings, WorkspaceSettings } from '../../../../shared/index.ts'
import { getState, useStore, update, patch, changeWorkspace } from '../../lib/store.ts'
import { navigate } from '../../lib/router.ts'
import { saveWorkspace } from '../../lib/remote/index.ts'
import { AVATAR_COLORS, ColorSwatches, Input, Button, Avatar, Badge, WorkspaceAvatar, Select, Toggle, SettingsSection, SettingsRow, Dialog, Popover, usePopover, openDialog, toast } from '../../design-system/index.ts'
import { HOME_VIEWS } from '../../shell/sidebarItems.ts'
import { available, hiddenPath, mayShow, officeOpen } from '../../lib/available.ts'
import { may } from '../../lib/rights/rights.ts'
import { shownHost } from '../../lib/mode.ts'
import { firstNameAfter } from '../../lib/names/index.ts'
import { nameProblem, slugProblem } from '../../lib/workspaceRules/index.ts'
import { openCustomize } from '../org/Sidebar.tsx'
import { personRole } from '../../lib/teamState.ts'
import { Card, Go, LICENCES, Page, TextField, Val, setIn, initialsOf } from './kit.tsx'
import { Sessions } from './sessions.tsx'
import { workspaceZone } from './workspaceZone.ts'
import { MOVED } from './oldAddress.ts'
import { profileUsername } from './profileName.ts'

function useMe() {
  const people = useStore(s => s.people)
  const meId = useStore(s => s.session.me)
  return people.find(p => p.id === meId)
}

type Refusal = { message: string; suggestion?: string | null | undefined }
type PreferenceChoice = 'home' | 'names' | 'weekStart' | 'timeFormat' | 'language'

const asDigest = (v: string) => v as NotificationSettings['digest']
const asTheme = (v: string) => v as PreferenceSettings['theme']

const VISIBLE_PROFILE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\u2800\ufff9-\ufffb]/u

function profileNameError(value: string): string {
  const name = value.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (!name) return 'Enter your name'
  if (name.includes('@')) return 'Use a name without @'
  if (name.length > 64) return 'Use a name of 64 characters or fewer'
  if (!VISIBLE_PROFILE.test(name) || /[\p{Bidi_Control}\p{Cc}]/u.test(name)) return 'Enter a name that can be seen'
  if (name.toLowerCase() === 'legan') return 'Choose a different name'
  return ''
}

const opts = (list: readonly string[]) => list.map(v => ({ value: v, label: v }))

export function Account() {
  const me = useMe()
  const email = useStore(s => s.session.email)
  const shared = useStore(s => s.workspaceInvites !== undefined && available('roles', s))
  const ws = useStore(s => s.workspace)
  const teams = useStore(s => s.teams)
  const username = useStore(s => s.settings.username)
  const office = useStore(officeOpen)
  const about = `How people in ${ws.name} see you, and where you’re logged in.`
  const pop = usePopover<HTMLButtonElement>()
  const emailRow = <SettingsRow label="Email" control={<span className="s-strongval">{email ?? me?.email}</span>} />
  if (!me) return <Page title="Profile" about={about}><SettingsSection><Card>{emailRow}</Card></SettingsSection></Page>
  const myTeams = teams.filter(t => t.members?.includes(me.id) && !t.archived).map(t => t.name)
  const uname = profileUsername(me, username?.[me.id])

  const rename = (raw: string) => {
    const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim()
    if (profileNameError(name)) return
    patch('people', me.id, { name, first: firstNameAfter(me, name), initials: initialsOf(name) })
    toast('Name updated')
  }

  return (
    <Page title="Profile" about={about}>
      <SettingsSection>
        <Card>
          <SettingsRow label="Avatar color" control={<>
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
          {emailRow}
          <SettingsRow field={!office} label="Full name" control={
            <TextField width={office ? 180 : undefined} value={me.name} label="Full name" onCommit={rename} normalize={v => v.normalize('NFC').replace(/\s+/g, ' ').trim()} validate={profileNameError} />
          } />
          <SettingsRow field={!office} label="Username" description="One word, like a nickname or first name" control={
            <TextField width={office ? 180 : undefined} value={uname} label="Username" normalize={v => v.trim().toLowerCase()}
              validate={v => !/^[a-z0-9._-]{2,}$/.test(v) ? 'Use at least 2 characters: a to z, 0 to 9, dots, dashes or underscores' : ''}
              onCommit={v => { patch('people', me.id, { username: v }); toast('Username updated') }} />
          } />
        </Card>
      </SettingsSection>

      <SettingsSection title="Workspace access">
        <Card>
          <SettingsRow label={ws.name} description={myTeams.join(', ') || 'No teams yet'} control={<Badge tone={me.role === 'Admin' ? 'accent' : 'neutral'}>{personRole(me, shared)}</Badge>} />
        </Card>
      </SettingsSection>

      {office && <Sessions />}

      <SettingsSection>
        <Card>
          <SettingsRow label="Your data" description="Email us from your account address to request, update, or delete your data."
            control={<a className="s-learn" href="mailto:support@legan.app">support@legan.app</a>} />
          {!office && <SettingsRow label="Open-source licenses" description="The software that Legan is built on."
            control={<a className="s-learn" href={LICENCES} target="_blank" rel="noreferrer">View licenses</a>} />}
        </Card>
      </SettingsSection>

      {!office && <Sessions />}
    </Page>
  )
}

export function Notifications() {
  const conversation = useStore(s => available('conversation', s) && mayShow(s, '/bot'))
  const office = useStore(officeOpen)
  const local = office && available('localSettings')
  const n = useStore(s => s.settings.notifications)
  const set = <K extends keyof NotificationSettings>(k: K, v: NotificationSettings[K]) => setIn('notifications', { [k]: v })
  const T = (k: Exclude<keyof NotificationSettings, 'digest'>, label: string, help: string) => <SettingsRow key={k} label={label} description={help} control={<Toggle checked={n[k]} onChange={v => set(k, v)} label={label} />} />
  return (
    <Page title="Notifications" about="When Legan tells you about your agents.">
      <SettingsSection title={!office ? undefined : available('reviews') ? 'Drafts and agents' : 'Agents'}>
        <Card>
          {T('draftReady', 'Work finished', 'When an agent finishes a task.')}
          {T('agentInput', 'Agent needs you', 'An agent asked a question, couldn’t finish or lost contact with your computer.')}
          {local && T('connectionLost', 'Connection lost', 'A paused draft needs you to sign in again.')}
          {local && T('emailSent', 'Email sent', 'When Gmail accepts an approved message.')}
          {conversation && <SettingsRow label="Bot notifications" description="Choose what Legan notifies you about and where." to="/bot?open=settings"><Val>Bot settings</Val><Go /></SettingsRow>}
        </Card>
      </SettingsSection>
      {local && <>
        <SettingsSection title="Issues">
          <Card>
            {T('assigned', 'Assigned to me', 'When a teammate gives you an issue.')}
            {T('mentions', 'Mentions', 'When someone mentions you in a comment.')}
          </Card>
        </SettingsSection>
        <SettingsSection title="Email">
          <Card>
            <SettingsRow label="Digest" description="Unread updates in one email." control={
              <Select variant="field" align="end" value={n.digest} options={opts(['Off', 'Daily', 'Weekly'])} onChange={v => set('digest', asDigest(v))} ariaLabel="Digest" width={160} />
            } />
          </Card>
        </SettingsSection>
      </>}
    </Page>
  )
}

const Pick = (props: ComponentProps<typeof Select>) => <Select variant="field" align="end" width={200} {...props} />

const plain = (office: boolean, beside: string, closed: string) => office ? beside : closed

function TextLeftBehind() {
  const here = shownHost()
  const old = MOVED ? here.replace(new RegExp(`^${MOVED.to}\\.`), `${MOVED.from}.`) : here
  if (old === here) return null
  return <p className="s-note">Missing text you didn’t send? <a className="s-learn" href={`//${old}/app/unsent`}>See it at the old address</a></p>
}

export function Preferences() {
  const p = useStore(s => s.settings.preferences)
  const office = useStore(officeOpen)
  const set = (k: PreferenceChoice | 'sourcesBeside', v: string | boolean) => setIn('preferences', { [k]: v })
  const S = (k: PreferenceChoice, label: string, options: readonly string[], help: string) => (
    <SettingsRow key={k} label={label} description={help} control={<Pick value={p[k]} options={opts(options)} onChange={v => set(k, v)} ariaLabel={label} />} />
  )
  return (
    <Page title="Preferences" about="Only you see these choices.">
      <SettingsSection>
        <Card>
          {office && S('home', 'Default home view', Object.keys(HOME_VIEWS).filter(view => !hiddenPath(HOME_VIEWS[view]!)), 'Select which view to display when launching Legan')}
          {S('names', 'Display names', ['Full name', 'First name'], plain(office, 'Select how names are displayed in the Legan interface', 'How names appear in Legan.'))}
          {S('weekStart', 'First day of the week', ['Monday', 'Sunday', 'Saturday'], plain(office, 'Used for date pickers', 'Used in date pickers.'))}
          {S('timeFormat', 'Time format', ['12-hour', '24-hour'], !office ? 'Used for activity and due dates.' : available('security') ? 'Used for issue activity, due dates, and audit entries.' : 'Used for issue activity and due dates.')}
          {S('language', 'Language', ['English', 'Tiếng Việt'], plain(office, 'Used for main navigation and Inbox controls', 'Used for menus.'))}
        </Card>
      </SettingsSection>
      {office && available('reviews') && (
        <SettingsSection title="Review">
          <Card>
            <SettingsRow label="Show sources beside drafts" description="Keep linked items open while you review" control={
              <Toggle checked={p.sourcesBeside} onChange={v => set('sourcesBeside', v)} label="Show sources beside drafts" />
            } />
          </Card>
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
  const office = useStore(officeOpen)
  const pointers = <SettingsRow label="Use pointer cursors" description="Show a pointer cursor on interactive elements."
    control={<Toggle checked={!!pointerCursors} onChange={v => setIn('preferences', { pointerCursors: v })} label="Use pointer cursors" />} />
  const themes = <SettingsRow label="Interface theme" description={office ? undefined : 'System follows your device.'} control={
    <Pick value={theme} options={THEMES} onChange={v => setIn('preferences', { theme: asTheme(v) })} ariaLabel="Interface theme" />
  } />
  if (!office) return <Page title="Appearance" about="How Legan looks to you. Nobody else sees a change."><Card>{themes}{pointers}</Card></Page>
  return (
    <Page title="Appearance">
      <SettingsSection>
        <Card>
          <SettingsRow label="App sidebar" description="Choose which items appear in the sidebar and their order."
            control={<Button onClick={openCustomize}>Customize</Button>} />
          {pointers}
        </Card>
        <Card>{themes}</Card>
      </SettingsSection>
    </Page>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ZONES = ['Ho Chi Minh City (GMT+7)', 'Bangkok (GMT+7)', 'Singapore (GMT+8)', 'Tokyo (GMT+9)', 'Sydney (GMT+11)', 'London (GMT+0)', 'Berlin (GMT+1)', 'New York (GMT-5)', 'Los Angeles (GMT-8)']

const DUE = 'Used for due dates and reminders.'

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
  toast(officeOpen(getState()) ? 'Workspace URL updated' : 'Address updated')
}

function WorkspaceTimeZone() {
  const workspace = useStore(s => s.settings.workspace)
  const [zones] = useState(() => Intl.supportedValuesOf('timeZone'))
  const chooses = useStore(s => may('region', 'change', s))
  const { description, ...picker } = workspaceZone(workspace, zones, setIn)
  const office = useStore(officeOpen)
  return (
    <SettingsSection title={office ? undefined : 'Time'}>
      <Card>
        <SettingsRow label="Time zone" description={office || workspace.timeZone === undefined ? description : DUE} control={!chooses ? picker.value.replaceAll('_', ' ') :
          <Pick {...picker} ariaLabel="Time zone" search searchPlaceholder="Search time zones" width={240} />
        } />
      </Card>
    </SettingsSection>
  )
}

export function Workspace({ openDelete, local = available('localSettings') }: { openDelete: boolean; local?: boolean }) {
  const ws = useStore(s => s.workspace)
  const w = useStore(s => s.settings.workspace)
  const names = useStore(s => may('workspace', 'change', s))
  const chooses = useStore(s => may('region', 'change', s))
  const set = (k: keyof WorkspaceSettings, v: string) => setIn('workspace', { [k]: v })
  const office = useStore(officeOpen)

  useEffect(() => { if (openDelete) { navigate('/settings/workspace', { replace: true }); openDeleteDialog() } }, [openDelete])

  return (
    <Page title={plain(office, 'Workspace', 'General')} about={`Everyone in ${ws.name} sees these details.`}>
      <SettingsSection>
        <Card>
          <SettingsRow label="Logo" control={<WorkspaceAvatar size={32} label={ws.initials} color={ws.color} />} />
          <SettingsRow field={!office && names} label={plain(office, 'Name', 'Workspace name')} control={!names ? ws.name :
            <TextField value={ws.name} label="Workspace name" normalize={v => v.trim()} validate={nameProblem}
              onCommit={renameWorkspace} />
          } />
          <SettingsRow field={!office && names} label={plain(office, 'URL', 'Address')} control={!names ? `${shownHost()}/${ws.slug}` :
            <TextField value={ws.slug} label={plain(office, 'Workspace URL', 'Address')} prefix={`${shownHost()}/`} normalize={v => v.trim().toLowerCase()}
              validate={slugProblem}
              onCommit={moveWorkspace} />
          } />
        </Card>
      </SettingsSection>

      {local ? (
        <SettingsSection size={office ? 'sm' : 'md'} title={plain(office, 'Time & region', 'Time')}>
          <Card>
            {office && <SettingsRow label="First month of the fiscal year" description="Used when grouping projects and issues quarterly, half-yearly, and yearly" control={!chooses ? w.fiscalMonth :
              <Pick value={w.fiscalMonth} options={opts(MONTHS)} onChange={v => set('fiscalMonth', v)} ariaLabel="First month of the fiscal year" width={180} />
            } />}
            <SettingsRow label="Time zone" description={plain(office, 'Default for due dates and reminders.', DUE)} control={!chooses ? w.timeZone :
              <Pick value={w.timeZone} options={opts(ZONES)} onChange={v => set('timeZone', v)} ariaLabel="Time zone" search searchPlaceholder="Search time zones" width={240} />
            } />
            {office && <SettingsRow label="Region" description="Set when a workspace is created and cannot be changed." control={w.region} />}
          </Card>
        </SettingsSection>
      ) : <WorkspaceTimeZone />}

      {office && local && available('billing') && (
        <SettingsSection size="sm" title="Member onboarding">
          <Card>
            <SettingsRow label="Welcome message" locked />
            <SettingsRow label="Announcements" locked />
            <SettingsRow label="Default home view" locked />
          </Card>
        </SettingsSection>
      )}

      {local && available('localWorkspace') && (
        <SettingsSection size={office ? 'sm' : 'md'} title="Danger zone">
          <Card>
            <SettingsRow label="Delete workspace" description={plain(office, 'Permanently removes issues, documents, drafts and connections.', 'Permanently removes its projects, documents and work orders.')} control={
              <Button kind="danger" onClick={openDeleteDialog}>Delete workspace</Button>
            } />
          </Card>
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
