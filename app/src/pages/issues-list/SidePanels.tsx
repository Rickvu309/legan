import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { Issue, IssueFilter, Team } from '../../../../shared/index.ts'
import { copyWithToast, Menu, Icon, IconButton, PriorityIcon, Select, StatusIcon, STATUSES } from '../../design-system/index.ts'
import { groupIssues, isClosed } from './model.ts'

type Ctx = Parameters<typeof groupIssues>[2]
type Choice = { id: string; label: string }
type Sort = { by: string; reversed: boolean }
type DetailRow = { id: string; field?: string; label: string | undefined; n: number; lead: ReactNode }

const SLICES = [
  { id: 'status', label: 'Status', plural: 'statuses' },
  { id: 'priority', label: 'Priority', plural: 'priorities' },
  { id: 'assignee', label: 'Assignee', plural: 'assignees' },
  { id: 'project', label: 'Project', plural: 'projects' },
  { id: 'label', label: 'Labels', plural: 'labels' },
]
const SEGMENTS = [{ id: 'none', label: 'No value' }, ...SLICES.slice(0, 3)]
const MEASURES = [{ id: 'count', label: 'Issue count' }, { id: 'done', label: 'Completed issues' }]
const RAMP = ['var(--accent)', 'var(--chart-mid)', 'var(--chart-low)', 'var(--status)', 'var(--chart-neutral)', 'var(--rule)']
const STATUS_RANK: Record<string, number> = Object.fromEntries(STATUSES.map((s, i) => [s.id, i]))
const NEUTRAL = ['backlog', 'todo', 'canceled']
const csvCell = (value: string | number | null) => /[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value)
const opts = (list: readonly Choice[]) => list.map(o => ({ value: o.id, label: o.label }))

function ticksFor(max: number) {
  const nice = [1, 2, 5]
  let step = 1
  for (let k = 1; Math.ceil(max / step) > 10; k++) step = nice[k % 3]! * 10 ** Math.floor(k / 3)
  const top = Math.ceil(max / step) * step
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, i) => i * step) }
}

function Pick({ label, value, options, onChange }: { label: string; value: string; options: readonly Choice[]; onChange: (value: string) => void }) {
  return (
    <div className="il-pick">
      <span className="il-pick-label" aria-hidden="true">{label}</span>
      <Select variant="field" className={'il-pick-sel' + (value === 'none' ? ' is-empty' : '')} value={value} options={opts(options)}
        onChange={onChange} ariaLabel={label} width={180} />
    </div>
  )
}

export function Insights({ issues, state, onClose }: { issues: Issue[]; state: Ctx; onClose: () => void }) {
  const [measure, setMeasure] = useState('count')
  const [slice, setSlice] = useState('status')
  const [segment, setSegment] = useState('none')
  const [sort, setSort] = useState<Sort>({ by: 'slice', reversed: false })
  const sliceMeta = SLICES.find(s => s.id === slice)!
  const optMenu = useRef<HTMLButtonElement>(null)
  const moreMenu = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<'opts' | 'more' | null>(null)

  const counted = useMemo(() => measure === 'done' ? issues.filter(isClosed) : issues, [issues, measure])
  const groups = useMemo(() => {
    const name = (g: { key: string; label: string | null }) => slice === 'label' ? state.labels.find(l => l.id === g.key)?.name ?? 'No label' : g.label
    let g = groupIssues(counted, slice, state).map(x => ({ ...x, label: name(x), n: x.count }))
    if (slice === 'status') g.sort((a, b) => STATUS_RANK[a.key]! - STATUS_RANK[b.key]!)
    if (sort.by === 'count') g.sort((a, b) => b.n - a.n)
    return sort.reversed ? g.reverse() : g
  }, [counted, slice, state, sort])
  const segs = useMemo(() => segment === 'none' ? [] : groupIssues(counted, segment, state).map(x => ({ key: x.key, label: x.label })), [counted, segment, state])
  const total = counted.length
  const { top, ticks } = ticksFor(Math.max(1, ...groups.map(g => g.n)))
  const measureLabel = MEASURES.find(m => m.id === measure)!.label
  const sortBy = (by: string) => setSort(s => ({ by, reversed: s.by === by ? !s.reversed : false }))

  const colorOf = (g: { key: string }) => {
    if (slice === 'status') return NEUTRAL.includes(g.key) ? 'var(--chart-neutral)' : STATUSES.find(s => s.id === g.key)?.color
    if (slice === 'label') return state.labels.find(l => l.id === g.key)?.color ?? 'var(--chart-neutral)'
    return RAMP[0]
  }
  const barOf = (g: { key: string; items: Issue[] }) => {
    if (segment === 'none') return <i style={{ background: colorOf(g), flex: 1 }} />
    const counts = new Map(groupIssues(g.items, segment, state).map(x => [x.key, x.count]))
    return segs.map((s, k) => {
      const count = counts.get(s.key)
      return count ? <i key={s.key} title={`${s.label}: ${count}`} style={{ background: RAMP[k % RAMP.length], flex: count }} /> : null
    })
  }
  const glyphOf = (g: { key: string }) => slice === 'status' ? <StatusIcon status={g.key} />
    : slice === 'priority' ? <PriorityIcon priority={g.key} />
    : slice === 'label' && g.key !== 'none' ? <span className="il-dot" style={{ background: colorOf(g) }} />
    : null

  const csv = () => {
    const text = [sliceMeta.label + ',' + measureLabel, ...groups.map(g => `${csvCell(g.label)},${g.n}`)].join('\n')
    copyWithToast(text, 'Copied as CSV')
  }
  const head = (by: string, label: string) => {
    const on = sort.by === by
    const ascending = by === 'slice' ? !sort.reversed : sort.reversed
    return (
      <div role="columnheader" className="il-td il-th" aria-sort={on ? (ascending ? 'ascending' : 'descending') : 'none'}>
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        <button type="button" className="il-th-btn" onClick={() => sortBy(by)}>
          <span>{label}</span>
          <Icon name="arrowRight" className={'il-th-dir' + (on ? ' on' : '') + (on && sort.reversed ? ' up' : '')} />
        </button>
      </div>
    )
  }

  return (
    <aside className="il-side il-insights" aria-label="Insights">
      <div className="il-ins-top">
        <div className="il-ins-head">
          <div className="il-ins-title"><span className="il-ins-count">{total}</span><span className="il-ins-unit">{total === 1 ? 'issue' : 'issues'}</span></div>
          <IconButton ref={optMenu} icon="display" label="Chart options" size="sm" onClick={() => setMenu('opts')} pressed={menu === 'opts'} />
          <IconButton ref={moreMenu} icon="more" label="More" size="sm" onClick={() => setMenu('more')} pressed={menu === 'more'} />
        </div>
        {menu === 'opts' && <Menu anchor={optMenu.current} align="end" onClose={() => setMenu(null)} width={184} items={[
          { header: 'Sort by' },
          { id: 'slice', label: sliceMeta.label, checked: sort.by === 'slice', onSelect: () => setSort({ by: 'slice', reversed: false }) },
          { id: 'count', label: measureLabel, checked: sort.by === 'count', onSelect: () => setSort({ by: 'count', reversed: false }) },
        ]} />}
        {menu === 'more' && <Menu anchor={moreMenu.current} align="end" onClose={() => setMenu(null)} width={184} items={[
          { id: 'csv', label: 'Copy as CSV', icon: 'copy', onSelect: csv },
          { id: 'close', label: 'Close insights', icon: 'close', onSelect: onClose },
        ]} />}
        <div className="il-picks">
          <Pick label="Measure" value={measure} options={MEASURES} onChange={setMeasure} />
          <Pick label="Slice" value={slice} options={SLICES} onChange={setSlice} />
          <Pick label="Segment" value={segment} options={SEGMENTS} onChange={setSegment} />
        </div>
      </div>
      <div className="il-chart">
        {total === 0 ? (
          <p className="il-chart-empty">{issues.length ? 'No completed issues to chart yet' : 'Charts fill in once this view has issues'}</p>
        ) : <>
          <div className="il-grid" aria-hidden="true">
            {ticks.map(t => (
              <div key={t} className={'il-gridline' + (t === 0 ? ' base' : '')} style={{ bottom: `${(t / top) * 100}%` }}>
                <span className="il-tick">{t}</span>
              </div>
            ))}
          </div>
          <div className="il-cols">
            {groups.map(g => (
              <div key={g.key} className="il-col" title={`${g.label}: ${g.n}`}>
                <div className="il-col-plot">
                  <div className="il-bar" style={{ height: `${(g.n / top) * 100}%` }}>
                    {barOf(g)}
                  </div>
                </div>
                <div className="il-col-tick">{glyphOf(g) ?? <span className="il-col-label">{g.label}</span>}</div>
              </div>
            ))}
          </div>
        </>}
      </div>
      {segment !== 'none' && total > 0 && (
        <div className="il-legend">{segs.map((s, k) => <span key={s.key}><i style={{ background: RAMP[k % RAMP.length] }} />{s.label}</span>)}</div>
      )}
      {total > 0 && <div className="il-table" role="table" aria-label={`${measureLabel} by ${sliceMeta.label.toLowerCase()}`}>
        <div className="il-tr" role="row">{head('slice', sliceMeta.label)}{head('count', measureLabel)}</div>
        <div className="il-tr" role="row">
          <div role="rowheader" className="il-td il-td-all">Across all {sliceMeta.plural}</div>
          <div role="cell" className="il-td il-td-n">{total}</div>
        </div>
        {groups.map(g => (
          <div key={g.key} className="il-tr" role="row">
            <div role="rowheader" className="il-td il-td-name">{glyphOf(g)}<span>{g.label}</span></div>
            <div role="cell" className="il-td il-td-n">{g.n}</div>
          </div>
        ))}
      </div>}
    </aside>
  )
}

const DIMENSIONS = [{ id: 'labels', label: 'Labels' }, { id: 'priority', label: 'Priority' }, { id: 'projects', label: 'Projects' }, { id: 'teams', label: 'Teams' }]

export function Details({ issues, state, filters, onToggle }: { issues: Issue[]; state: Ctx & { teams: readonly Team[] }; filters: readonly IssueFilter[]; onToggle: (field: string, value: string) => void }) {
  const [tab, setTab] = useState('labels')
  const rows = useMemo((): DetailRow[] => {
    if (tab === 'labels') {
      const c: Record<string, number> = {}
      for (const i of issues) for (const l of i.labels || []) c[l] = (c[l] || 0) + 1
      return state.labels.filter(l => c[l.id]).map(l => ({ id: l.id, field: 'labels', label: l.name, n: c[l.id]!, lead: <span className="il-dot" style={{ background: l.color }} /> }))
    }
    if (tab === 'priority') {
      const c: Record<string, number> = {}
      for (const i of issues) c[i.priority || 'none'] = (c[i.priority || 'none'] || 0) + 1
      return ['urgent', 'high', 'medium', 'low', 'none'].filter(p => c[p]).map(p => ({ id: p, label: { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' }[p], n: c[p]!, lead: <PriorityIcon priority={p} /> }))
    }
    if (tab === 'projects') {
      const c: Record<string, number> = {}
      for (const i of issues) if (i.project) c[i.project] = (c[i.project] || 0) + 1
      return state.projects.filter(p => c[p.id]).map(p => ({ id: p.id, field: 'project', label: p.name, n: c[p.id]!, lead: <Icon name="project" /> }))
    }
    const c: Record<string, number> = {}
    for (const i of issues) c[i.team!] = (c[i.team!] || 0) + 1
    return state.teams.filter(t => c[t.id]).map(t => ({ id: t.id, label: t.name, n: c[t.id]!, lead: <Icon name={t.icon} /> }))
  }, [tab, issues, state])
  const empty = !issues.length ? 'No issues in this view' : { labels: 'None of these issues have labels', projects: 'None of these issues are in a project' }[tab]
  return (
    <aside className="il-side il-details" aria-label="Details">
      <div className="il-detail-pick">
        <Select variant="field" className="il-detail-sel" value={tab} options={opts(DIMENSIONS)} onChange={setTab} ariaLabel="Details by" width={120} />
      </div>
      {rows.length === 0 ? <div className="il-detail-empty">{empty}</div> : (
        <div className="il-detail-list">
          {rows.map(r => {
            const on = r.field && filters.find(f => f.field === r.field)?.values.includes(r.id)
            const Tag = r.field ? 'button' : 'div'
            return (
              <Tag key={r.id} type={r.field ? 'button' : undefined} className={'il-detail-row' + (r.field ? ' link' : '') + (on ? ' on' : '')}
                aria-pressed={r.field ? !!on : undefined} onClick={r.field ? () => onToggle(r.field!, r.id) : undefined}>
                {r.lead}<span className="name">{r.label}</span><span className="n">{r.n}</span>
              </Tag>
            )
          })}
        </div>
      )}
    </aside>
  )
}
