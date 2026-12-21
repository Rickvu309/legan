import type { AgentSettings } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { Toggle, Select, SettingsSection, SettingsCard, SettingsRow, Button, LeganLogo } from '../../design-system/index.ts'
import { Page, Go, Val, MenuRow, Bar, setIn } from './kit.tsx'
import { PLANS } from './billing.tsx'
import { APPROVERS } from './features.tsx'
import { COMPUTERS_LABEL, computersOf } from '../../lib/agent/computer.ts'

type Assigner = AgentSettings['assigners']

const ASSIGNERS: Record<Assigner, string> = { 'Team members': 'Only members of teams Legan has joined.', 'Admins only': 'Only workspace admins.', Anyone: 'Any member of the workspace.' }

const ASSIGNER_NAMES = Object.keys(ASSIGNERS) as Assigner[]
const SEND_THROUGH: { id: AgentSettings['sendThrough']; label: string }[] = [{ id: 'Gmail', label: 'Gmail' }, { id: 'Drafts only', label: 'Drafts only, never send' }]
const asApprover = (v: string) => v as AgentSettings['approver']

export const SOURCES: AgentSettings['sources'][] = ['Linked only', 'Linked and team files']

export function Agents() {
  const a = useStore(s => s.settings.agent)
  const computer = useStore(s => s.computer)
  const computers = useStore(s => s.computers)
  const { synced, list } = computersOf({ computers, computer })
  const online = list.filter(c => c.status === 'online').length
  const plan = useStore(s => s.settings.billing.plan)
  const limit = (PLANS[plan] || PLANS.Team).drafts
  const set = (c: Partial<AgentSettings>) => setIn('agent', c)
  const access = available('agentAccess')
  return (
    <Page title={"AI & agents"} sub={available('reviews') ? 'Agents prepare private drafts. A person approves every send.' : 'Agents work on your issues, documents and projects.'}>
      <SettingsSection className="s-section" title="Installed agents">
        <SettingsCard flush>
          <SettingsRow href={access ? hrefTo('/settings/agents/legan') : undefined} icon={<LeganLogo size={16} />} label="Legan" description="Emails, summaries and project updates from linked items.">
            {access && <><Val>{a.enabled ? 'Enabled' : 'Paused'}</Val><Go /></>}
          </SettingsRow>
          <SettingsRow href={hrefTo('/settings/agents/computer')} icon="computer" label={COMPUTERS_LABEL} description="Where Legan runs sessions with Claude Code or Codex.">
            <Val>{synced ? (list.length ? `${online} of ${list.length} online` : 'None yet') : computer.name || 'Not connected'}</Val><Go />
          </SettingsRow>
          {access && <MenuRow icon="people" label="Who can assign work" help={ASSIGNERS[a.assigners]} value={a.assigners} width={200}
            items={ASSIGNER_NAMES.map(v => ({ id: v, label: v, checked: a.assigners === v, onSelect: () => set({ assigners: v }) }))} />}
        </SettingsCard>
      </SettingsSection>
      {(access || available('usage')) && <SettingsSection className="s-section" title="Usage">
        <SettingsCard flush>
          {available('usage') && <SettingsRow label="Drafts this month" description={`${a.draftsUsed} of ${limit} included in the ${plan} plan`}>
            <Bar value={(a.draftsUsed / limit) * 100} />
          </SettingsRow>}
          {access && <SettingsRow label="Share draft feedback" description="Helps improve suggestions. Never used to train models.">
            <Toggle size="lg" checked={a.feedback} onChange={v => set({ feedback: v })} label="Share draft feedback" />
          </SettingsRow>}
        </SettingsCard>
      </SettingsSection>}
      <SettingsSection className="s-section" title="Rules for every agent">
        <SettingsCard flush>
          <SettingsRow href={available('security') ? hrefTo('/settings/security') : undefined} label="Read linked items" description="Only issues, documents and files linked to the work"><Val>{access ? a.sources : 'Linked only'}</Val></SettingsRow>
          {available('reviews') && <SettingsRow label="Send email" description="For 50+ recipients, a second person checks the list first."><Val>{a.sendThrough === 'Drafts only' ? 'Drafts only' : 'Approval required'}</Val></SettingsRow>}
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

export function AgentSetup() {
  const a = useStore(s => s.settings.agent)
  const teams = useStore(s => s.teams)
  const set = (c: Partial<AgentSettings>) => setIn('agent', c)
  const live = teams.filter(t => !t.archived)
  const picked = live.filter(t => a.teams.includes(t.id)).map(t => t.name)
  return (
    <Page crumbs={{ to: '/settings/agents', icon: 'bot', label: 'AI & agents', current: 'Legan' }}
      icon={<LeganLogo size={24} />} title="Legan" sub="Prepares emails, summaries and project updates."
      actions={<Button disabled={!a.enabled} onClick={() => navigate('/workbench')}>Test with a brief</Button>}>

      <SettingsSection className="s-section" title="Access">
        <SettingsCard flush>
          <SettingsRow label="Enable Legan" description="Pause tasks and draft suggestions across the workspace.">
            <Toggle size="lg" checked={a.enabled} onChange={v => set({ enabled: v })} label="Enable Legan" />
          </SettingsRow>
          <MenuRow label="Teams" help="Legan can take work in these teams." value={picked.join(', ') || 'No teams'} width={220}
            items={live.map(t => ({
              id: t.id, label: t.name, checked: a.teams.includes(t.id), keepOpen: true,
              onSelect: () => set({ teams: a.teams.includes(t.id) ? a.teams.filter(x => x !== t.id) : [...a.teams, t.id] }),
            }))} />
          <MenuRow label="Sources" help={a.sources === 'Linked only' ? 'Only items you link.' : 'Linked items and files from selected teams.'} value={a.sources} width={220}
            items={SOURCES.map(v => ({ id: v, label: v, checked: a.sources === v, onSelect: () => set({ sources: v }) }))} />
          {available('reviews') && <MenuRow label="Send through" help="Drafts go out from the approver’s mailbox." value={a.sendThrough === 'Drafts only' ? 'Drafts only' : 'Gmail'} width={220}
            items={SEND_THROUGH.map(o => ({ ...o, checked: (a.sendThrough === 'Drafts only' ? 'Drafts only' : 'Gmail') === o.id, onSelect: () => set({ sendThrough: o.id }) }))} />}
        </SettingsCard>
      </SettingsSection>

      {available('reviews') && <SettingsSection className="s-section" title="Review and sending">
        <SettingsCard flush>
          <SettingsRow label="Approver" description="Approves the message and sends it.">
            <Select variant="field" align="end" value={a.approver} options={APPROVERS} onChange={v => set({ approver: asApprover(v) })} ariaLabel="Approver" width={160} />
          </SettingsRow>
          <SettingsRow label="Second reviewer for 50+ recipients" description="Checks the recipient list before the owner sends."><Val strong>Always on</Val></SettingsRow>
          <SettingsRow label="Send on a schedule" description="An approved message must be sent immediately."><Val strong>Blocked</Val></SettingsRow>
        </SettingsCard>
      </SettingsSection>}
    </Page>
  )
}
