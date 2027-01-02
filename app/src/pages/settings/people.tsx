import { useStore } from '../../lib/store.ts'
import { available, officeOpen } from '../../lib/available.ts'
import { teamRights, teamVisibility } from '../../lib/teamState.ts'
import { hrefTo } from '../../lib/router.ts'
import { Button, Icon, EmptyState, Select, SettingsSection, SettingsCard, SettingsRow } from '../../design-system/index.ts'
import { Page, Go, Val } from './kit.tsx'
import { actions } from '../../shell/actions.ts'
import { TeamPeople } from './teamPeople.tsx'
import { inTriage } from '../../lib/triage.ts'
import { mayOpen } from './entries.ts'
import { useFeedingChannels } from './remoteChannelPages.tsx'
import { CHANNELS } from './channels.ts'

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

export function TeamSettings({ id }: { id: string }) {
  const privacy = useStore(s => available('privateTeams', s))
  const viewer = useStore(s => s.workspace.role)
  const myId = useStore(s => s.session.me)
  const team = useStore(s => s.teams.find(t => t.id === id))
  const issues = useStore(s => s.issues)
  const projects = useStore(s => s.projects)
  const sharing = useStore(s => s.workspaceInvites !== undefined && available('sharing', s))
  const feeding = useFeedingChannels(id)
  const connects = useStore(s => mayOpen('email', s))
  const office = useStore(officeOpen)
  const crumbs = { to: '/teams', label: 'Teams' }
  if (!team || !teamRights(team, myId, viewer).visible) return <Page crumbs={crumbs}><EmptyState title="Team not found" /></Page>
  const rights = teamRights(team, myId, viewer)
  const vis = teamVisibility(team)
  if (!team.members) return (
    <Page crumbs={crumbs} icon={<span style={{ display: 'contents', color: team.color }}><Icon name={team.icon} size={24} /></span>}
      title={team.name} sub={rights.joinNotice}
      actions={rights.membership(myId) ? <Button kind="primary" onClick={() => actions.joinTeam?.(team)}>Join team</Button> : team.joined && rights.joinNotice ? 'Joining…' : undefined} />
  )
  const intake = (kind: string) => !feeding ? null : feeding.includes(kind) ? 'Lands here' : 'Off'
  return (
    <Page crumbs={crumbs} icon={<span style={{ display: 'contents', color: team.color }}><Icon name={team.icon} size={24} /></span>}
      title={team.name} about={vis === 'Private' ? 'Only its members can open its projects.' : 'Everyone in the workspace can open its projects.'} sub={vis === 'Private' ? 'Only its members can open its issues and projects' : privacy ? 'Accessible to all workspace members' : undefined}>
      {(rights.manage || (!sharing && office)) && <SettingsSection className="s-section">
        <SettingsCard flush>
          {rights.manage && <SettingsRow icon="sGeneral" label="General" description="Name and identifier" onClick={() => actions.editTeam?.(team)}><Val>{team.key}</Val><Go /></SettingsRow>}
          {!sharing && office && <SettingsRow icon="people" label="Members" href={hrefTo('/team/' + team.id)}><Val>{plural(team.members.length, 'member')}</Val><Go /></SettingsRow>}
          {privacy && rights.manage && <SettingsRow icon="sSecurity" label="Visibility" description={vis !== 'Private' && (office ? 'Only people on a private team can open its issues and projects' : 'Only people on a private team can open its projects.')}
            control={<Select variant="field" align="end" value={vis} options={['Workspace', 'Private']} onChange={value => actions.teamVisibility?.(team, value)} ariaLabel="Visibility" />} />}
        </SettingsCard>
      </SettingsSection>}
      {sharing && <TeamPeople team={team} />}
      {office && <>
        <SettingsSection className="s-section" title="Issues">
          <SettingsCard flush>
            <SettingsRow icon="triage" label="Triage" description="Accept or decline new requests" href={hrefTo('/team/' + team.id + '/triage')}><Val>{plural(inTriage(issues, team.id).length, 'request')}</Val><Go /></SettingsRow>
            {connects && Object.entries(CHANNELS).map(([kind, c]) => (
              <SettingsRow key={kind} icon={c.icon} label={`${c.label} intake`} description={c.intake} href={hrefTo(c.route)}><Val>{intake(kind)}</Val><Go /></SettingsRow>
            ))}
            <SettingsRow icon="sLabels" label="Labels" description="Shared by every team in the workspace" href={hrefTo('/settings/labels')}><Go /></SettingsRow>
            <SettingsRow icon="teamOps" label="Templates" href={hrefTo('/settings/templates')}><Go /></SettingsRow>
          </SettingsCard>
        </SettingsSection>
        <SettingsSection className="s-section" title="Projects">
          <SettingsCard flush>
            <SettingsRow icon="projects" label="Projects" description="Projects this team leads" href={hrefTo('/team/' + team.id + '/projects')}><Val>{plural(projects.filter(p => p.team === team.id).length, 'project')}</Val><Go /></SettingsRow>
          </SettingsCard>
        </SettingsSection>
      </>}
    </Page>
  )
}
