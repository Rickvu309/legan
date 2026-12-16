import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon, LeganLogo } from '../../design-system'
import { Page, Go, Val, MenuRow, TextField, Bar } from '../settings/kit.jsx'
import { AGENTS, FIRM_TYPES, STEPS, firmLabel, setProfile, seenLabel } from './model.js'

const STEP_LABELS = { welcome: 'Welcome', profile: 'About you', computer: 'Connect your computer', channels: 'Channels', project: 'First project', task: 'First task' }
export const STATUS_LABEL = { not_connected: 'Not connected', pairing: 'Waiting to pair', online: 'Online', offline: 'Offline', error: 'Needs attention' }

export function Overview() {
  const setup = useStore(s => s.betaSetup)
  const templates = useStore(s => s.setupTemplates)
  const guidelines = useStore(s => s.setupGuidelines)
  const { profile, computer: c, onboarding: o, accounts } = setup
  const count = o.done.length + o.skipped.length
  const next = STEPS.find(s => !o.done.includes(s) && !o.skipped.includes(s))
  const custom = templates.items.filter(t => !t.builtIn).length
  const active = guidelines.filter(g => g.enabled).length
  const attention = c.status === 'offline' || c.status === 'error'

  return (
    <Page title="Setup" sub="How Legan runs your tasks and writes your documents.">
      {!o.finished && (
        <SettingsSection className="s-section" title="Get started">
          <SettingsCard flush>
            <div className="s-alert bs-resume">
              <span className="bs-logo"><LeganLogo size={24} /></span>
              <div className="main">
                <div className="t">Finish setting up Legan</div>
                <div className="s">{count} of {STEPS.length} steps done{next && <>. Next: {STEP_LABELS[next]}</>}</div>
                <Bar value={(count / STEPS.length) * 100} />
              </div>
              <Button kind="primary" onClick={() => navigate('/beta/start')}>{count ? 'Resume' : 'Start'}</Button>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      {attention && (
        <SettingsSection className="s-section" title="Needs attention">
          <SettingsCard flush>
            <div className="s-alert">
              <Icon name={c.status === 'offline' ? 'bsComputer' : 'alertCircle'} />
              <div className="main">
                <div className="t">{c.status === 'offline' ? `${c.name} is offline` : `${c.name} can’t run tasks`}</div>
                <div className="s">{c.status === 'offline' ? `Last seen ${seenLabel(c.lastSeenAt)}. New tasks wait until it’s back.` : `${AGENTS[c.agent].label} needs to be installed or updated.`}</div>
              </div>
              <Button onClick={() => navigate('/beta/setup/computer')}>Open</Button>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection className="s-section" title="At a glance">
        <div className="s-stats">
          <a className="s-stat" href="#/beta/setup/computer">
            <div className="k"><Icon name="bsComputer" />Computer</div>
            <div className="n">{STATUS_LABEL[c.status]}</div>
            <div className="d">{c.name ? `${AGENTS[c.agent].label} ${c.agentVersion || ''}`.trim() : 'Claude Code or Codex'}</div>
          </a>
          <a className="s-stat" href="#/beta/setup/templates">
            <div className="k"><Icon name="documents" />Templates</div>
            <div className="n">{templates.items.length}</div>
            <div className="d">{custom ? `${custom} uploaded by you` : 'Legan standard only'}</div>
          </a>
          <a className="s-stat" href="#/beta/setup/guidelines">
            <div className="k"><Icon name="edit" />Guidelines</div>
            <div className="n">{guidelines.length}</div>
            <div className="d">{guidelines.length ? `${active} in use` : 'None yet'}</div>
          </a>
        </div>
      </SettingsSection>

      <SettingsSection className="s-section" title="About you">
        <SettingsCard flush>
          <SettingsRow label="Your role" description="Legan writes at the level your role expects.">
            <TextField value={profile.role} label="Your role" placeholder="Senior associate" onCommit={role => setProfile({ role: role.trim() })} normalize={v => v.trim()} />
          </SettingsRow>
          <MenuRow label="Type of firm" help="Sets suggested templates and examples." value={firmLabel(profile.firmType) || 'Not set'} width={240}
            items={FIRM_TYPES.map(f => ({ id: f.id, label: f.label, icon: f.icon, checked: profile.firmType === f.id, onSelect: () => setProfile({ firmType: f.id }) }))} />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection className="s-section" title="Accounts and channels">
        <SettingsCard flush>
          <SettingsRow href="#/beta/setup/accounts" label="Email" description={accounts.email.status === 'connected' ? `Send tasks from ${accounts.email.address}` : 'Send tasks to Legan by email'}>
            <Val>{accounts.email.status === 'connected' ? 'Connected' : 'Not set up'}</Val><Go />
          </SettingsRow>
          <SettingsRow href="#/beta/setup/accounts" label="Telegram" description={accounts.telegram.status === 'connected' ? `Chat as ${accounts.telegram.handle}` : 'Hand over tasks and get results in Telegram'}>
            <Val>{accounts.telegram.status === 'connected' ? 'Connected' : 'Not set up'}</Val><Go />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}
