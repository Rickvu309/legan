import { useMemo, useState } from 'react'
import { Field, FilterBar, FormDialog, Input, SegmentedControl, Select, Stack, Text, openDialog, toast } from '../../design-system'
import { navigate } from '../../lib/router.ts'
import { insert, uid, useStore } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { stamped } from '../../lib/when.ts'
import { useDisplayPeople } from '../../lib/presentation.ts'
import { applyFilters, filterSentences, teamIssuesFor, useReviewIndex, valueLabel } from './model.js'
import { keptFilters } from './viewChanges.js'
import { barFiltersOf, issueFilterFields, projectBarFilters, projectFilterFields, projectRules, projectSentences, toggleIn } from './filterFields.jsx'

const KINDS = [{ id: 'issues', label: 'Issues' }, { id: 'projects', label: 'Projects' }]

function Labeled({ label, children }) {
  return (
    <Stack gap={1.5} fullWidth>
      <Text as="div" size="xs" weight="medium" tone="heading">{label}</Text>
      {children}
    </Stack>
  )
}

function ViewDialog({ close, kind: opened, choose, team, filters: initial, prefs, tab, base }) {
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
  const [name, setName] = useState(() => !first ? '' : first.field === 'text' ? first.values[0] : valueLabel(first.field, first.values[0], ctx))
  const [kind, setKind] = useState(opened)
  const [filters, setFilters] = useState(initial)
  const [shared, setShared] = useState('Only me')
  const issueView = kind === 'issues'
  const pool = useMemo(() => base ?? teamIssuesFor('all', issues, team), [base, issues, team])
  const fields = useMemo(() => issueView ? issueFilterFields(filters, ctx, pool, index) : projectFilterFields(filters, { people, teams, health }),
    [issueView, filters, ctx, pool, index, people, teams, health])
  const bar = useMemo(() => issueView ? barFiltersOf(filters, ctx) : projectBarFilters(filters, fields), [issueView, filters, ctx, fields])
  const toggle = (field, value) => setFilters(cur => toggleIn(cur, field, value))
  const title = name.trim()

  const save = () => {
    const id = uid('view')
    const record = { id, kind, name: title, owner: me, shared, updated: stamped('Jan 13'), favorite: false }
    if (issueView) {
      const spec = keptFilters(filters)
      insert('savedViews', { ...record, team, spec, filters: filterSentences(spec, ctx), tab, prefs, count: applyFilters(pool, spec, index).length }, true)
    } else {
      insert('savedViews', { ...record, rules: projectRules(filters), filters: projectSentences(filters, fields) }, true)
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
        <div onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault() }}>
          <FilterBar filters={bar} availableFilters={fields} onAdd={(_, field, option) => toggle(field.id, option.value)}
            onText={issueView ? text => toggle('text', text) : undefined} onEdit={toggle}
            onRemove={field => setFilters(cur => cur.filter(f => f.field !== field))} onClear={() => setFilters([])}
            onToggleOperator={issueView ? (field, op) => setFilters(cur => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f)) : undefined} />
        </div>
      </Labeled>
      {available('members') && <Field label="Shared with">
        <Select variant="field" style={{ width: 200 }} options={['Only me', ...teams.filter(t => t.joined).map(t => t.name), 'Workspace']} value={shared} onChange={setShared} />
      </Field>}
    </FormDialog>
  )
}

export const openViewDialog = ({ kind = 'issues', choose = false, team = null, filters = [], prefs, tab, base } = {}) =>
  openDialog(close => <ViewDialog close={close} kind={kind} choose={choose} team={team} filters={filters} prefs={prefs} tab={tab} base={base} />)
