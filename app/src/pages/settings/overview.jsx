import { privateTeam } from '../org/teamState.js'
import { useStore } from '../../lib/store.js'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon } from '../../design-system'
import { Page, Go, Val } from './kit.jsx'
import { PLANS } from './billing.jsx'
import { reconnectGmail } from './connections.jsx'

export function Overview() {
  const ws = useStore(s => s.workspace)
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const settings = useStore(s => s.settings)
  const connections = useStore(s => s.connections)
  const gmail = connections.find(c => c.id === 'gmail')
  const drive = connections.find(c => c.id === 'drive')
  const cal = connections.find(c => c.id === 'calendar')
  const plan = PLANS[settings.billing.plan] || PLANS.Team
  const admins = people.filter(p => p.role === 'Admin').length
  const open = Math.max(0, plan.seats - people.length)
  const privateTeams = teams.filter(t => !t.archived && privateTeam(t)).length
  const agentOn = settings.agent.enabled
  const attention = gmail?.status === 'needs-signin'

  return (
    <Page title="Settings" sub={`Manage ${ws.name}, your account and what agents can do.`}>
      {attention && (
        <SettingsSection className="s-section" title="Needs attention">
          <SettingsCard flush>
            <div className="s-alert">
              <Icon name="mail" />
              <div className="main">
                <div className="t">Gmail needs sign-in<span className="mail">{gmail.account}</span></div>
                <div className="s">CL-16 meeting summary saved. Nothing was sent.</div>
              </div>
              <Button kind="primary" onClick={reconnectGmail}>Reconnect</Button>
            </div>
          </SettingsCard>
        </SettingsSection>
      )}

      <SettingsSection className="s-section" title="Workspace" style={attention ? { marginTop: 44.6 } : undefined}>
        <div className="s-stats">
          <a className="s-stat" href="#/settings/members">
            <div className="k"><Icon name="members" />Members</div>
            <div className="n">{people.length}</div>
            <div className="d">{admins} admin{admins === 1 ? '' : 's'}, {open} seat{open === 1 ? '' : 's'} open</div>
          </a>
          <a className="s-stat" href="#/settings/teams">
            <div className="k"><Icon name="teams" />Teams</div>
            <div className="n">{teams.filter(t => !t.archived).length}</div>
            <div className="d">{privateTeams} private team{privateTeams === 1 ? '' : 's'}</div>
          </a>
          <a className="s-stat" href="#/settings/billing">
            <div className="k"><Icon name="cPlan" />Plan</div>
            <div className="n">{settings.billing.plan}</div>
            <div className="d">{settings.billing.renews ? `Renews ${settings.billing.renews}` : 'No renewal'}</div>
          </a>
        </div>
      </SettingsSection>

      <SettingsSection className="s-section" title="Agents and connections" style={{ marginTop: 36.6 }}>
        <SettingsCard flush>
          <SettingsRow href="#/settings/agents/legan" label="Legan" description="Reads linked items. Prepares private drafts. Never sends without approval.">
            <Val>{agentOn ? 'Enabled' : 'Paused'}</Val><Go />
          </SettingsRow>
          {drive && <SettingsRow href="#/settings/connections" label="Google Drive" description={drive.description}><Val>{drive.status === 'connected' ? 'Connected' : 'Not connected'}</Val><Go /></SettingsRow>}
          {cal && <SettingsRow href="#/settings/connections" label="Google Calendar" description={cal.description}><Val>{cal.status === 'connected' ? 'Connected' : 'Not connected'}</Val><Go /></SettingsRow>}
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}
