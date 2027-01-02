import { useMemo } from 'react'
import type { ReactElement } from 'react'
import { copyWithToast, Button, IconButton, LeganLogo, Menu, toast, usePopover, Crumbs, Panel, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { pageLink } from '../../lib/pageLink.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { update, useStore } from '../../lib/store.ts'
import type { AppState } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { useKnownBuilds } from './builds.ts'
import { AGENT_IDS, computersOf } from '../../lib/agent/computer.ts'
import { readyWithoutSignIn, useAccounts } from '../../lib/accounts/accounts.ts'
import { STATE_LABEL } from '../../lib/agent/agentSession.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import { actions } from '../../shell/actions.ts'
import { AgentList as UntypedAgentList, ComputerList as UntypedComputerList } from '../settings/lists.tsx'
import { useTitledText } from './kit/RecordText.tsx'
import { ownSessions, workList } from './workList.ts'
import { COMPUTER_LINK } from './sessions.ts'

type ComputerRows = { computers: ReturnType<typeof useComputers>; empty?: string }

const ComputerList = UntypedComputerList as (props: ComputerRows) => ReactElement
const AgentList = UntypedAgentList as (props: ComputerRows) => ReactElement

const RECENT = 5
const NONE: never[] = []

type WorkItem = ReturnType<typeof workList>['loose'][number]
type Permission = { icon: string; title: string; text: string; value: string }

const localAgents = (computer: AppState['computer']) => AGENT_IDS.filter(id => computer.agents?.[id] && computer.agents[id].state !== 'missing')
  .map(id => ({ id, problem: computer.agents[id]!.state === 'ready' ? undefined : computer.agents[id]!.state }))

const stateWord = (item: WorkItem) => item.done ? STATE_LABEL.complete
  : item.statusLabel ?? STATE_LABEL[item.state!] ?? (item.status === 'running' ? STATE_LABEL.active : 'Open')

function useComputers() {
  const computer = useStore(s => s.computer)
  const computers = useStore(s => s.computers)
  return useMemo(() => {
    const { synced, list } = computersOf({ computers, computer })
    if (synced) return list
    return list.map(c => ({ ...c, lastSeenAt: computer.status === 'online' ? 'now' : null, agents: localAgents(computer) }))
  }, [computer, computers])
}

function useRecent() {
  const sessions = useStore(s => s.agentSessions) ?? NONE
  const chats = useStore(s => s.runs) ?? NONE
  const issues = useStore(s => s.issues) ?? NONE
  const agentRuns = useStore(s => s.agentRuns) ?? NONE
  const subagentsHere = useSubagentsHere()
  const builds = useKnownBuilds()
  return useMemo(() => {
    const list = workList({ sessions: ownSessions(sessions), chats, issues, agentRuns, builds, grouping: 'none' })
    const flat: WorkItem[] = []
    const walk = (items: WorkItem[]) => items.forEach(i => { flat.push(i); walk(i.children) })
    walk([...list.groups.flatMap(g => g.items), ...list.loose, ...list.running, ...list.done])
    return flat.sort((a, b) => (b.time ?? '').localeCompare(a.time ?? '')).slice(0, RECENT)
  }, [sessions, chats, issues, agentRuns, builds, subagentsHere]) // eslint-disable-line react-hooks/exhaustive-deps
}

export function Agent() {
  const starred = useStore(s => s.agentStarred)
  const myEmail = useStore(s => s.people.find(p => p.id === s.session.me)?.email)
  const stored = useStore(s => s.settings.agent)
  const settings = available('agentAccess') ? stored : { ...stored, enabled: true, sources: 'Linked only' }
  const linked = settings.sources === 'Linked only'
  const draftsOnly = settings.sendThrough === 'Drafts only'
  const mail = available('reviews')
  const permissions = [
    { icon: 'docRow', title: linked ? 'Read linked items' : 'Read linked items and team files',
      text: !linked ? 'Includes files from selected teams.' : 'When you assign work, Legan reads the items you link.', value: settings.enabled ? 'Allowed' : 'Paused' },
    mail && { icon: 'mail', title: 'Send an email', text: draftsOnly ? 'Sending is off for this workspace.' : 'You approve every send. Lists of 50+ need a second review.',
      value: draftsOnly ? 'Drafts only' : 'Approval required' },
    mail && { icon: 'shield', title: 'Delete messages', text: 'Legan can’t delete mail.', value: 'Blocked' },
  ].filter((p): p is Permission => Boolean(p))
  const connection = useStore(s => s.connections?.find(c => c.id === 'gmail'))
  const gmail = connection?.status
  const email = connection?.account || myEmail
  const computers = useComputers()
  const noSignIn = readyWithoutSignIn(useAccounts()).length > 0
  const recent = useRecent()
  const titled = useTitledText()
  const addComputer = () => actions.addComputer ? actions.addComputer() : navigate(COMPUTER_LINK)
  const more = usePopover<HTMLButtonElement>()
  const star = () => { update({ agentStarred: !starred }); toast(starred ? 'Removed from favorites' : 'Added to favorites') }
  return (
    <Panel
      title={<Crumbs items={[{ label: 'Workspace', to: '/workspace' }, { label: 'Agents', to: '/settings/agents' }, { label: 'Legan' }]} />}
      actions={<>
        <IconButton icon="star" label={starred ? 'Remove from favorites' : 'Add to favorites'} pressed={starred} onClick={star} />
        <IconButton ref={more.ref} icon="more" label="More" pressed={more.open} onClick={more.toggle} />
      </>}
    >
      {more.open && (
        <Menu anchor={more.anchor} onClose={more.close} align="end" width={220}
          items={[
            { id: 'wb', label: 'Open Work', icon: 'asChat', onSelect: () => navigate('/work') },
            available('agentAccess') && { id: 'perm', label: 'Manage permissions', icon: 'shield', onSelect: () => navigate('/settings/agents/legan') },
            { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(), 'Link copied') },
          ].filter((item): item is Exclude<typeof item, false> => Boolean(item))} />
      )}
      <div className="as-profile">
        <div className="as-profile-head"><span className="as-profile-mark"><LeganLogo size={48} /></span><h1>Legan</h1></div>
        <p className="as-profile-desc">{!settings.enabled ? 'Legan is paused.' : mail ? 'Prepares emails, summaries and project updates from files you choose.' : 'Answers questions and writes documents from the work you link.'}</p>
        <div className="as-profile-actions">
          <Button kind="primary" onClick={() => navigate('/work')}>Open Work</Button>
          {available('agentAccess') && <Button onClick={() => navigate('/settings/agents/legan')}>Manage permissions</Button>}
        </div>
        <SettingsSection className="as-section" title="Computers"
          actions={<Button size="sm" icon="plus" onClick={addComputer}>Add computer</Button>}>
          <ComputerList computers={computers} empty="No computers yet" />
        </SettingsSection>
        <SettingsSection className="as-section" title="Ready to work" description={noSignIn ? 'Each computer needs one of these, signed in or with a hub or an AI address.' : 'Each computer needs one of these, signed in.'}>
          <AgentList computers={computers} />
        </SettingsSection>
        <SettingsSection className="as-section" title="Permissions">
          <SettingsCard flush>
            {permissions.map(p => (
              <SettingsRow key={p.title} icon={p.icon} label={p.title} description={p.text}
                href={available('agentAccess') ? hrefTo('/settings/agents/legan') : undefined}>{p.value}</SettingsRow>
            ))}
          </SettingsCard>
        </SettingsSection>
        <SettingsSection className="as-section" title="Recent work">
          <SettingsCard flush>
            {recent.length ? recent.map(item => (
              <SettingsRow key={item.id} size="sm" label={item.title} description={titled(item.subtitle)} href={hrefTo('/work/' + item.id)}>
                {stateWord(item)}
              </SettingsRow>
            )) : <SettingsRow size="sm" label="No recent work yet" />}
          </SettingsCard>
        </SettingsSection>
        {available('integrations') && <div className="as-gmail">
          <span>Gmail, {gmail === 'connected' ? `connected as ${email}` : gmail === 'needs-signin' ? `sign in again as ${email}` : 'not connected'}</span>
          <Button onClick={() => navigate('/settings/connections/gmail')}>{gmail === 'connected' ? 'Manage Gmail' : gmail === 'needs-signin' ? 'Reconnect Gmail' : 'Connect Gmail'}</Button>
        </div>}
      </div>
    </Panel>
  )
}
