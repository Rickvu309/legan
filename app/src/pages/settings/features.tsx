import type { CSSProperties } from 'react'
import type { AgentSettings, FeatureSettings, ProjectStatus } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { available, factoryOn, mayShow, officeOpen } from '../../lib/available.ts'
import { besideOthers, may } from '../../lib/rights/rights.ts'
import { hrefTo, navigate } from '../../lib/router.ts'
import { Button, Icon, Select, Toggle, SettingsSection, SettingsRow } from '../../design-system/index.ts'
import { PROJECT_STATUS, ProjectStatusIcon } from '../workspace/common.tsx'
import { Card, Page, Val, setIn } from './kit.tsx'

type FeatureId = keyof FeatureSettings
type ToggleRow = { key: string; group?: 'agent'; local?: boolean; label: string; help?: string; helpClosed?: string; helpBeside?: string; linkBeside?: { label: string; to: string }; type: 'toggle'; value: boolean; locked?: undefined }
type SelectRow = { key: string; group?: 'agent'; local?: boolean; label: string; help?: string; type: 'select'; options: readonly string[]; value?: string; locked?: undefined }
type InfoRow = { key?: undefined; local?: undefined; label: string; help?: string; type?: undefined; value?: string; locked?: boolean }
type Row = ToggleRow | SelectRow | InfoRow
type ControlRow = ToggleRow | SelectRow
type Section = { title?: string; statuses: true; rows?: undefined } | { title?: string; statuses?: undefined; rows: Row[] }
type Feature = { title: string; sub?: string; open?: { label: string; to: string; shown?: typeof factoryOn }; sections: Section[] }
type StatusEntry = { id: string; label: string; color?: string; icon?: string; hint?: string; note?: string }

const opts = (list: readonly string[]) => list.map(v => ({ value: v, label: v }))
export const APPROVERS: AgentSettings['approver'][] = ['Issue owner', 'Team lead', 'Any admin']

export const FEATURES: Record<FeatureId, Feature> = {
  'project-updates': {
    title: 'Project updates', sub: 'How leads post progress on their projects.',
    sections: [
      { rows: [
        { key: 'reminders', local: true, label: 'Update reminders', help: 'Ask project leads for an update on a schedule.', type: 'toggle', value: true },
        { key: 'cadence', local: true, label: 'Reminder schedule', help: 'When leads get the reminder.', type: 'select', options: ['Weekly', 'Every two weeks', 'Monthly'], value: 'Weekly' },
        { key: 'day', local: true, label: 'Reminder day', type: 'select', options: ['Monday', 'Wednesday', 'Friday'], value: 'Friday' },
      ] },
    ],
  },
  'project-statuses': {
    title: 'Project statuses',
    sections: [
      { title: 'Statuses', statuses: true },
      { title: 'Health', rows: [
        { key: 'health', label: 'Project health', help: 'Show health in project lists and filters.', type: 'toggle', value: true },
      ] },
    ],
  },
  work: {
    title: 'Work', sub: 'Where Legan works on tasks and prepares drafts for you.',
    open: { label: 'Open Work', to: '/work' },
    sections: [
      { rows: [
        { key: 'enabled', label: 'Enable Work', help: 'Show Work in the sidebar for every member.', type: 'toggle', value: true },
        { key: 'retention', local: true, label: 'Keep finished chats', help: 'Older chats are removed from Work.', type: 'select', options: ['30 days', '90 days', '1 year', 'Forever'], value: '90 days' },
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
        { key: 'updates', local: true, label: 'Initiative updates', help: 'Ask owners for an update on a schedule.', type: 'select', options: ['Off', 'Weekly', 'Monthly'], value: 'Monthly' },
      ] },
      { title: 'Sub-initiatives', rows: [
        { label: 'Nested initiatives', locked: true },
      ] },
    ],
  },
  documents: {
    title: 'Documents', sub: 'Defaults for new documents in the workspace.',
    open: { label: 'Open documents', to: '/documents' },
    sections: [
      { rows: [
        { key: 'access', label: 'Default access', help: 'Who can open a new document.', type: 'select', options: ['Workspace', 'Team', 'Only me'], value: 'Only me' },
        { key: 'history', label: 'Version history', type: 'toggle', value: true },
        { key: 'export', label: 'Allow export', help: 'Members can download documents as Word or PDF.', helpBeside: 'When this is off, only the workspace owner can download documents and decks.', type: 'toggle', value: true },
      ] },
    ],
  },
  factory: {
    title: 'Software factory', sub: 'Turn requirements into blueprints, work orders and pull requests, built on your own computers.',
    open: { label: 'Open Factory', to: '/factory', shown: factoryOn },
    sections: [
      { rows: [
        { key: 'enabled', label: 'Enable software factory', help: 'Turns Factory on for the workspace, with a Factory tab in every project. Building is by invitation for now.', helpClosed: 'Turns Factory on for every project in the workspace.', helpBeside: 'Turns Factory on for the workspace. The Owner and Admins always have it. You choose which Members have it in Members.', linkBeside: { label: 'Open Members', to: '/members' }, type: 'toggle', value: factoryOn({ settings: {} }) },
      ] },
    ],
  },
}

function describe(row: Row, beside: boolean, choosesMembers: boolean, office: boolean) {
  if (!beside || row.type !== 'toggle' || !row.helpBeside || (row.linkBeside && !choosesMembers)) return (!office && row.type === 'toggle' && row.helpClosed) || row.help
  return row.linkBeside ? <>{row.helpBeside} <a href={hrefTo(row.linkBeside.to)}>{row.linkBeside.label}</a></> : row.helpBeside
}

export function FeaturePage({ id }: { id: FeatureId }) {
  const f = FEATURES[id]
  const saved = useStore(s => s.settings.features?.[id])
  const settings = useStore(s => s.settings)
  const isBeside = useStore(besideOthers)
  const office = useStore(officeOpen)
  const opens = useStore(s => office && !!f.open && mayShow(s, f.open.to))
  const choosesMembers = useStore(s => s.workspaceFactoryMembers === true)
  const canEdit = useStore(s => may('workspace', 'change', s))
  const savedValues: Record<string, unknown> | undefined = saved
  const groupValues = (group: 'agent'): Record<string, unknown> => settings[group]
  const get = <R extends ControlRow>(r: R) => (r.group ? groupValues(r.group)?.[r.key] : savedValues?.[r.key] ?? r.value) as R['value']
  const set = (r: ControlRow, v: string | boolean) => r.group ? setIn(r.group, { [r.key]: v }) : setIn('features', { [id]: { ...saved, [r.key]: v } })
  const control = (r: Row) => {
    if (r.type === 'toggle') return canEdit ? <Toggle checked={get(r)} onChange={v => set(r, v)} label={r.label} /> : <Val>{get(r) ? 'On' : 'Off'}</Val>
    if (r.type === 'select') return canEdit ? <Select variant="field" align="end" value={get(r)} options={opts(r.options)} onChange={v => set(r, v)} ariaLabel={r.label} width={200} /> : <Val>{get(r)}</Val>
    return r.value
  }
  return (
    <Page title={f.title} sub={f.sub} actions={f.open && opens && (f.open.shown?.({ settings }) ?? true) && <Button onClick={() => navigate(f.open!.to)}>{f.open.label}</Button>}>
      {f.sections.map((sec, i) => sec.statuses ? <ProjectStatuses key={i} title={sec.title} /> : (
        <SettingsSection key={i} title={sec.title}>
          <Card>
            {sec.rows.filter(r => !r.local || available('localSettings')).map(r => <SettingsRow key={r.label} label={r.label} description={describe(r, isBeside, choosesMembers, office)} locked={r.locked} control={r.locked ? undefined : control(r)} />)}
          </Card>
        </SettingsSection>
      ))}
    </Page>
  )
}

const TINT: Record<string, string> = { statusTodo: 'var(--status-todo)' }
const status = (id: ProjectStatus) => PROJECT_STATUS.find(x => x.id === id)!
const tintStyle = (tint: string | undefined): CSSProperties & { '--tint': string | undefined } => ({ '--tint': tint })
const STATUSES: StatusEntry[] = [
  { ...status('planned'), note: 'Default' },
  status('active'),
  { id: 'paused', label: 'Paused', icon: 'statusTodo', hint: 'Counts as in progress' },
  status('completed'),
  status('canceled'),
]

function ProjectStatuses({ title }: { title: string | undefined }) {
  const projects = useStore(s => s.projects)
  const count = (id: string) => projects.filter(p => p.status === id).length
  return (
    <SettingsSection title={title}>
      <Card className="s-statuses">
        {STATUSES.map(st => <StatusRow key={st.id} st={st} n={count(st.id)} />)}
      </Card>
    </SettingsSection>
  )
}

function StatusRow({ st, n }: { st: StatusEntry; n: number }) {
  return (
    <div className="s-strow">
      <span className="s-sttile" style={tintStyle(st.color || TINT[st.icon ?? ''])}>{st.icon ? <Icon name={st.icon} /> : <ProjectStatusIcon status={st.id} size={14} />}</span>
      <div className="s-sttext">
        <div className="a">{st.label}</div>
        {n > 0 && <div className="b">{n} {n === 1 ? 'project' : 'projects'}</div>}
        {st.hint && <div className="b">{st.hint}</div>}
      </div>
      {st.note && <Val>{st.note}</Val>}
    </div>
  )
}
