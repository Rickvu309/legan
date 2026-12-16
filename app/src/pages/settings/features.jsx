import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { Button, Icon, Select, Toggle, SettingsSection, SettingsCard, SettingsRow } from '../../design-system'
import { PROJECT_STATUS } from '../workspace/common.jsx'
import { Page, Val, setIn } from './kit.jsx'

const opts = list => list.map(v => ({ value: v, label: v }))
// Shared with Agents > Legan > Approver, so both screens show and change one value.
export const APPROVERS = ['Issue owner', 'Team lead', 'Any admin']

// Feature and project settings pages, one config each. Values live in settings.features[page][key].
export const FEATURES = {
  'project-updates': {
    title: 'Project updates', sub: 'How leads post progress on their projects.',
    open: { label: 'Open projects', to: '/projects' },
    sections: [
      { rows: [
        { key: 'reminders', label: 'Update reminders', help: 'Ask project leads for an update on a schedule.', type: 'toggle', value: true },
        { key: 'cadence', label: 'Reminder schedule', help: 'When leads get the reminder.', type: 'select', options: ['Weekly', 'Every two weeks', 'Monthly'], value: 'Weekly' },
        { key: 'day', label: 'Reminder day', type: 'select', options: ['Monday', 'Wednesday', 'Friday'], value: 'Friday' },
      ] },
    ],
  },
  'project-statuses': {
    title: 'Project statuses', sub: 'The stages a project moves through.',
    open: { label: 'Open projects', to: '/projects' },
    sections: [
      { title: 'Statuses', statuses: true },
      { title: 'Health', rows: [
        { key: 'health', label: 'Project health', help: 'Show health in project lists and filters.', type: 'toggle', value: true },
      ] },
    ],
  },
  work: {
    title: 'Work', sub: 'Where Legan runs tasks and prepares drafts for you.',
    open: { label: 'Open Work', to: '/workbench' },
    sections: [
      { rows: [
        { key: 'enabled', label: 'Enable Work', help: 'Show Work in the sidebar for every member.', type: 'toggle', value: true },
        { key: 'sources', label: 'Show sources beside runs', help: 'Keep linked items open while a task runs.', type: 'toggle', value: true },
        { key: 'retention', label: 'Keep finished runs', help: 'Older runs are removed from Work.', type: 'select', options: ['30 days', '90 days', '1 year', 'Forever'], value: '90 days' },
      ] },
    ],
  },
  automations: {
    title: 'Automations', sub: 'Rules that act on issues and drafts for your teams.',
    open: { label: 'Open automations', to: '/automations' },
    sections: [
      { rows: [
        { key: 'enabled', label: 'Enable automations', help: 'Members can create rules for their teams.', type: 'toggle', value: true },
        { key: 'who', label: 'Who can create automations', type: 'select', options: ['All members', 'Admins only'], value: 'All members' },
        { key: 'notify', label: 'Notify the owner when a rule fails', type: 'toggle', value: true },
      ] },
    ],
  },
  reviews: {
    title: 'Reviews', sub: 'How drafts from agents are approved before they go out.',
    open: { label: 'Open reviews', to: '/reviews' },
    sections: [
      { rows: [
        { label: 'Require approval', help: 'Agents never send anything without a person approving it.', value: 'Always on' },
        { key: 'approver', group: 'agent', label: 'Default approver', help: 'Who reviews a draft when no one is assigned.', type: 'select', options: APPROVERS },
        { key: 'expire', label: 'Expire unreviewed drafts', type: 'select', options: ['Never', 'After 7 days', 'After 30 days'], value: 'Never' },
      ] },
    ],
  },
  initiatives: {
    title: 'Initiatives', sub: 'Group projects under the goals they serve.',
    open: { label: 'Open initiatives', to: '/initiatives' },
    sections: [
      { rows: [
        { key: 'enabled', label: 'Enable initiatives', help: 'Show Initiatives in the sidebar.', type: 'toggle', value: true },
        { key: 'updates', label: 'Initiative updates', help: 'Ask owners for an update on a schedule.', type: 'select', options: ['Off', 'Weekly', 'Monthly'], value: 'Monthly' },
      ] },
      { title: 'Sub-initiatives', rows: [
        { label: 'Nested initiatives', help: 'Break an initiative into smaller ones.', locked: true },
      ] },
    ],
  },
  documents: {
    title: 'Documents', sub: 'Defaults for new documents in the workspace.',
    open: { label: 'Open documents', to: '/documents' },
    sections: [
      { rows: [
        { key: 'access', label: 'Default access', help: 'Who can open a new document.', type: 'select', options: ['Workspace', 'Team', 'Only me'], value: 'Only me' },
        { key: 'history', label: 'Version history', help: 'Keep every revision of a document.', type: 'toggle', value: true },
        { key: 'export', label: 'Allow export', help: 'Members can download documents as Word or PDF.', type: 'toggle', value: true },
      ] },
    ],
  },
}

export function FeaturePage({ id }) {
  const f = FEATURES[id]
  const saved = useStore(s => s.settings.features?.[id])
  const settings = useStore(s => s.settings)
  // A row with `group` reads and writes settings[group][key], a value another settings page also edits.
  const get = r => r.group ? settings[r.group]?.[r.key] : saved?.[r.key] ?? r.value
  const set = (r, v) => r.group ? setIn(r.group, { [r.key]: v }) : setIn('features', { [id]: { ...saved, [r.key]: v } })
  const control = r => {
    if (r.type === 'toggle') return <Toggle checked={get(r)} onChange={v => set(r, v)} label={r.label} />
    if (r.type === 'select') return <Select variant="field" align="end" value={get(r)} options={opts(r.options)} onChange={v => set(r, v)} ariaLabel={r.label} width={200} />
    return r.value
  }
  return (
    <Page title={f.title} sub={f.sub} actions={<Button onClick={() => navigate(f.open.to)}>{f.open.label}</Button>}>
      {f.sections.map((sec, i) => sec.statuses ? <ProjectStatuses key={i} title={sec.title} /> : (
        <SettingsSection key={i} title={sec.title}>
          <SettingsCard>
            {sec.rows.map(r => <SettingsRow key={r.label} label={r.label} description={r.help} locked={r.locked} control={r.locked ? undefined : control(r)} />)}
          </SettingsCard>
        </SettingsSection>
      ))}
    </Page>
  )
}

// Linear's project statuses: a grey bar per category, then each status with its tinted icon and how many projects
// use it. Statuses share the Projects page's names and icons. Each icon's own colour tints its tile.
const TINT = { statusBacklog: 'var(--status-backlog)', statusTodo: 'var(--status-todo)', statusInProgress: 'var(--pending)', statusDone: 'var(--accent)', statusCanceled: 'var(--status)' }
const status = id => PROJECT_STATUS.find(x => x.id === id)
const STATUS_GROUPS = [
  { label: 'Planned', statuses: [{ ...status('planned'), note: 'Default' }] },
  { label: 'In progress', statuses: [status('active'), { id: 'paused', label: 'Paused', icon: 'statusTodo' }] },
  { label: 'Completed', statuses: [status('completed')] },
  { label: 'Canceled', statuses: [status('canceled')] },
]

function ProjectStatuses({ title }) {
  const projects = useStore(s => s.projects)
  const count = id => projects.filter(p => p.status === id).length
  return (
    <SettingsSection title={title}>
      <SettingsCard className="s-statuses">
        {STATUS_GROUPS.map(g => (
          <div key={g.label} role="group" aria-label={g.label}>
            <div className="s-stbar">{g.label}</div>
            {g.statuses.map(st => {
              const n = count(st.id)
              return (
                <div key={st.id} className="s-strow">
                  <span className="s-sttile" style={{ '--tint': TINT[st.icon] }}><Icon name={st.icon} /></span>
                  <div className="s-sttext">
                    <div className="a">{st.label}</div>
                    {n > 0 && <div className="b">{n} {n === 1 ? 'project' : 'projects'}</div>}
                  </div>
                  {st.note && <Val>{st.note}</Val>}
                </div>
              )
            })}
          </div>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
