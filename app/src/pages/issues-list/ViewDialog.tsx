import { useMemo, useState, type ReactNode } from 'react'
import type { Issue, IssueFilter, SavedIssueView, SavedProjectView } from '../../../../shared/index.ts'
import { Field, FilterBar, FormDialog, Input, SegmentedControl, Select, Stack, Text, openDialog, toast } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { insert, uid, useStore } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { stamped } from '../../lib/when.ts'
import { useDisplayPeople } from '../../lib/presentation.ts'
import { applyFilters, filterSentences, teamIssuesFor, useReviewIndex, valueLabel, type prefsOf } from './model.ts'
import { keptFilters } from './viewChanges.ts'
import { barFiltersOf, issueFilterFields, projectBarFilters, projectFilterFields, projectRules, projectSentences, toggleIn } from './filterFields.tsx'

type ViewOptions = {
  kind?: string
  choose?: boolean
  team?: string | null
  filters?: IssueFilter[]
  prefs?: ReturnType<typeof prefsOf> | undefined
  tab?: string | undefined
  base?: Issue[] | undefined
}
type ViewDialogProps = Required<Pick<ViewOptions, 'kind' | 'choose' | 'team' | 'filters'>> & Pick<ViewOptions, 'prefs' | 'tab' | 'base'> & { close: () => void }

const KINDS = [{ id: 'issues', label: 'Issues' }, { id: 'projects', label: 'Projects' }]

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={1.5} fullWidth>
      <Text as="div" size="xs" weight="medium" tone="heading">{label}</Text>
      {children}
    </Stack>
  )
}

function ViewDialog({ close, kind: opened, choose, team, filters: initial, prefs, tab, base }: ViewDialogProps) {
  const live = useStore(s => s.workspaceInvites !== undefined)
  const sharing = useStore(s => available('sharing', s))
  const me = useStore(s => s.session.me)
  const issues = useStore(s => s.issues)
  const teams = useStore(s => s.teams)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const health = useStore(s => s.settings.features?.['project-statuses']?.health !== false)
  const people = useDisplayPeople()
  const index = useReviewIndex()
  const ctx = useMemo(() => ({ people, labels, projects, teams }), [people, labels, projects, teams])
  const first = initial[0]
  const [name, setName] = useState(() => !first ? '' : first.field === 'text' ? first.values[0]! : valueLabel(first.field, first.values[0]!, ctx))
  const [kind, setKind] = useState(opened)
  const [filters, setFilters] = useState(initial)
  const [shared, setShared] = useState('Only me')
  const issueView = kind === 'issues'
  const pool = useMemo(() => base ?? teamIssuesFor('all', issues, team), [base, issues, team])
  const fields = useMemo(() => issueView ? issueFilterFields(filters, ctx, pool, index) : projectFilterFields(filters, { people, teams, health }),
    [issueView, filters, ctx, pool, index, people, teams, health])
  const bar = useMemo(() => issueView ? barFiltersOf(filters, ctx) : projectBarFilters(filters, fields), [issueView, filters, ctx, fields])
  const toggle = (field: string, value: string) => setFilters(cur => toggleIn(cur, field, value))
  const title = name.trim()

  const save = () => {
    const id = uid('view')
    const record = { id, kind, name: title, owner: me, shared, updated: stamped('Jan 13'), favorite: false }
    if (issueView) {
      const spec = keptFilters(filters)
      insert('savedViews', { ...record, team, spec, filters: filterSentences(spec, ctx), tab, prefs, count: applyFilters(pool, spec, index).length } as SavedIssueView, true)
    } else {
      insert('savedViews', { ...record, rules: projectRules(filters), filters: projectSentences(filters, fields) } as SavedProjectView, true)
    }
    close()
    if (kind !== opened) navigate(kind === 'projects' ? '/views?tab=projects' : '/views')
    toast('View saved', { action: 'Open', onAction: () => navigate('/view/' + id) })
  }

  return (
    <FormDialog title="New view" onClose={close} width={520} top={150} submitLabel="Save view" disabled={!title} onSubmit={save}>
      <Field label="Name" required>
        <Input id="view-name" autoFocus value={name} onChange={e => setName(e.target.value)} onFocus={e => e.target.select()} placeholder="Due this week" />
      </Field>
      {choose && <Labeled label="Show">
        <SegmentedControl label="Show" options={KINDS} value={kind} onChange={next => { setKind(next); setFilters([]) }} />
      </Labeled>}
      <Labeled label="Filters">
        <div onKeyDown={e => { if (!e.nativeEvent.isComposing && e.keyCode !== 229 && e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault() }}>
          <FilterBar filters={bar} availableFilters={fields} onAdd={(_, field, option) => toggle(field.id, option!.value as string)}
            onText={issueView ? text => toggle('text', text) : undefined} onEdit={toggle}
            onRemove={field => setFilters(cur => cur.filter(f => f.field !== field))} onClear={() => setFilters([])}
            onToggleOperator={issueView ? (field, op) => setFilters(cur => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f)) : undefined} />
        </div>
      </Labeled>
      {sharing && <Field label="Shared with">
        <Select variant="field" style={{ width: 200 }} options={['Only me', ...teams.filter(t => t.joined && t.members).map(t => ({ value: live ? t.id : t.name, label: t.name })), 'Workspace']} value={shared} onChange={setShared} />
      </Field>}
    </FormDialog>
  )
}

export const openViewDialog = ({ kind = 'issues', choose = false, team = null, filters = [], prefs, tab, base }: ViewOptions = {}) =>
  openDialog(close => <ViewDialog close={close} kind={kind} choose={choose} team={team} filters={filters} prefs={prefs} tab={tab} base={base} />)
