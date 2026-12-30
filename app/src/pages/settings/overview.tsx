import { teamVisibility } from '../../lib/teamState.ts'
import { useStore } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon, LeganLogo } from '../../design-system/index.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { Page, Go, Val } from './kit.tsx'
import { mayOpen } from './entries.ts'
import { PLANS } from './billing.tsx'
import { reconnectGmail } from './connections.tsx'

const LICENCES = '/assets/app/licences.txt'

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
  const privateTeams = teams.filter(t => !t.archived && teamVisibility(t) === 'Private').length
  const agentOn = settings.agent.enabled
  const linked = available('integrations')
  const connects = useStore(s => mayOpen('connections', s))
  const attention = linked && gmail?.status === 'needs-signin'

  return (
    <Page title="Overview" sub={`Manage ${ws.name}, your account and what agents can do.`}>
      {attention && (
        <SettingsSection className="s-section s-ov" title="Needs attention">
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

      <SettingsSection className="s-section s-ov" title="Workspace">
        <div className="s-stats">
          <a className="s-stat" href={hrefTo('/settings/members')}>
            <div className="k"><Icon name="members" />Members</div>
            <div className="n">{people.length}</div>
            <div className="d">{admins} admin{admins === 1 ? '' : 's'}{available('billing') && <>, {open} seat{open === 1 ? '' : 's'} open</>}</div>
          </a>
          <a className="s-stat" href={hrefTo('/settings/teams')}>
            <div className="k"><Icon name="teams" />Teams</div>
            <div className="n">{teams.filter(t => !t.archived).length}</div>
            <div className="d">{privateTeams} private team{privateTeams === 1 ? '' : 's'}</div>
          </a>
          {available('billing') && <a className="s-stat" href={hrefTo('/settings/billing')}>
            <div className="k"><Icon name="cPlan" />Plan</div>
            <div className="n">{settings.billing.plan}</div>
            <div className="d">{settings.billing.renews ? `Renews ${settings.billing.renews}` : 'No renewal'}</div>
          </a>}
        </div>
      </SettingsSection>

      <SettingsSection className="s-section s-ov" title="Agents and connections"
        actions={connects && <Button size="sm" kind="ghost" className="s-headbtn" onClick={() => navigate('/settings/connections')}>View all</Button>}>
        <SettingsCard flush>
          <SettingsRow href={available('agentAccess') ? hrefTo('/settings/agents/legan') : undefined} icon={<LeganLogo size={16} />} label="Legan" description={available('reviews') ? 'Reads linked items. Prepares private drafts. Never sends without approval.' : 'Reads linked items. Works on your issues, documents and projects.'}>
            {available('agentAccess') && <><Val>{agentOn ? 'Enabled' : 'Paused'}</Val><Go /></>}
          </SettingsRow>
          {linked && drive && <SettingsRow href={hrefTo('/settings/connections')} icon="docRow" label="Google Drive" description={drive.description}><Val>{drive.status === 'connected' ? 'Connected' : 'Not connected'}</Val><Go /></SettingsRow>}
          {linked && cal && <SettingsRow href={hrefTo('/settings/connections')} icon="calendar" label="Google Calendar" description={cal.description}><Val>{cal.status === 'connected' ? 'Connected' : 'Not connected'}</Val><Go /></SettingsRow>}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection className="s-section s-ov" title="About">
        <SettingsCard flush>
          <SettingsRow label={<a className="pc-link" href={LICENCES} target="_blank" rel="noreferrer">Licences of the software inside Legan</a>} description="The code and fonts of other projects that Legan uses." />
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}
