import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon } from '../../design-system'
import { Page, Go, Val, MenuRow, TextField, Bar } from '../settings/kit.jsx'
import { AGENTS, AGENT_IDS, WORK_TYPES, agentOf, agentIssues, computerStatus, workLabel, setProfile, setWorkType, seenLabel, useGetStarted } from './model.js'
export const STATUS_LABEL = { not_connected: 'Not connected', pairing: 'Waiting to pair', online: 'Online', offline: 'Offline', error: 'Needs attention' }

const ISSUE_TITLE = {
  missing: (label, name) => `${label} isn’t installed on ${name}`,
  outdated: (label, name) => `${label} needs an update on ${name}`,
  sandbox: (label, name) => `${label} can’t write files on ${name}`,
}

function attentionItems(c) {
  if (c.status === 'offline') {
    return [{ icon: 'bsComputer', title: `${c.name} is offline`, text: `Last seen ${seenLabel(c.lastSeenAt)}. New tasks wait until it’s back.` }]
  }
  const issues = agentIssues(c)
  return issues.map(id => {
    const label = AGENTS[id].label
    const other = AGENT_IDS.find(o => o !== id && !issues.includes(o))
    return {
      icon: 'alertCircle',
      title: ISSUE_TITLE[agentOf(c, id).state](label, c.name),
      text: (other ? `${AGENTS[other].label} still works. ` : '') + `Tasks set to ${label} wait until it’s fixed.`,
    }
  })
}

// The rest of a good start. Each row ticks itself once the work exists, and the list goes away when all are done.
function GetStarted() {
  const { items, done, total, next } = useGetStarted()
  if (done === total) return null
  return (
    <SettingsSection className="s-section" title="Get started" description={`${done} of ${total} done`}>
      <SettingsCard flush>
        <div className="bs-checklist-bar"><Bar value={(done / total) * 100} /></div>
        {items.map(i => (
          <a key={i.id} href={'#' + i.to} className={'bs-check-row' + (i.done ? ' done' : '')} aria-current={i === next ? 'step' : undefined}
            aria-label={`${i.label}, ${i.done ? 'done' : 'to do'}`} aria-describedby={i.done ? undefined : 'bs-check-' + i.id}>
            <Icon name={i.done ? 'statusDone' : 'statusTodo'} size={16} />
            <span className="main">
              <span className="a">{i.label}</span>
              {!i.done && <span className="b" id={'bs-check-' + i.id}>{i.text}</span>}
            </span>
            {i === next && <span className="bs-next">Next</span>}
            {!i.done && <Go />}
          </a>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}

export function Overview() {
  const setup = useStore(s => s.betaSetup)
  const channels = useStore(s => s.channels)
  const templates = useStore(s => s.setupTemplates)
  const guidelines = useStore(s => s.setupGuidelines)
  const { profile, computer: c, onboarding: o } = setup
  const custom = templates.items.filter(t => !t.builtIn).length
  const active = guidelines.filter(g => g.enabled).length
  const alerts = attentionItems(c)
  const email = channels.email.status === 'connected'
  const telegram = channels.telegram.status === 'connected'

  return (
    <Page title="Setup" sub="How Legan runs your tasks and writes your documents.">
      <GetStarted />

      {alerts.length > 0 && (
        <SettingsSection className="s-section" title="Needs attention">
          <SettingsCard flush>
            {alerts.map(x => (
              <div key={x.title} className="s-alert">
                <Icon name={x.icon} />
                <div className="main">
                  <div className="t">{x.title}</div>
                  <div className="s">{x.text}</div>
                </div>
                <Button onClick={() => navigate('/beta/setup/computer')} aria-label={`Open ${x.title}`}>Open</Button>
              </div>
            ))}
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection className="s-section" title="At a glance">
        <div className="s-stats">
          <a className="s-stat" href="#/beta/setup/computer">
            <div className="k"><Icon name="bsComputer" />Computer</div>
            <div className="n">{STATUS_LABEL[computerStatus(c)]}</div>
            <div className="d">{c.name ? `${AGENTS[c.agent].label} ${agentOf(c, c.agent).version || ''}`.trim() : 'Claude Code or Codex'}</div>
          </a>
          <a className="s-stat" href="#/beta/setup/templates">
            <div className="k"><Icon name="documents" />Templates</div>
            <div className="n">{templates.items.length}</div>
            <div className="d">{custom ? `${custom} uploaded by you` : 'Legan standard only'}</div>
          </a>
          <a className="s-stat" href="#/beta/setup/guidelines">
            <div className="k"><Icon name="edit" />Guidelines</div>
            <div className="n">{guidelines.length}</div>
            <div className="d">{guidelines.length ? `${active} in use` : 'Add your house style'}</div>
          </a>
        </div>
      </SettingsSection>

      <SettingsSection className="s-section" title="About you">
        <SettingsCard flush>
          <SettingsRow label="Your role" description="Legan writes at the level your role expects.">
            <TextField value={profile.role} label="Your role" placeholder="Senior associate" onCommit={role => setProfile({ role: role.trim() })} normalize={v => v.trim()} />
          </SettingsRow>
          <MenuRow label="Type of work" help="Sets suggested tasks and templates." value={workLabel(o.workType) || 'Not set'} width={240}
            items={WORK_TYPES.map(w => ({ id: w.id, label: w.label, icon: w.icon, checked: o.workType === w.id, onSelect: () => setWorkType(w.id) }))} />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection className="s-section" title="Accounts and channels">
        <SettingsCard flush>
          <SettingsRow href="#/beta/channels" label="Email" description={email ? `Send tasks to ${channels.email.address}` : 'Send tasks to Legan by email'}>
            <Val>{email ? 'Connected' : 'Not set up'}</Val><Go />
          </SettingsRow>
          <SettingsRow href="#/beta/channels" label="Telegram" description={telegram ? `Chatting as @${channels.telegram.username}` : 'Hand over tasks and get results in Telegram'}>
            <Val>{telegram ? 'Connected' : 'Not set up'}</Val><Go />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}
