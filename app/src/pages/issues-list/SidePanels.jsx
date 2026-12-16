import { useMemo, useRef, useState } from 'react'
import { copyWithToast, Chip, Menu, Icon, IconButton, Avatar, PriorityIcon, StatusIcon, Tabs } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { groupIssues, isClosed } from './model.js'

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

function Pick({ label, value, options, onChange }) {
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  return (
    <div className="il-pick">
      <div className="il-pick-label">{label}</div>
      <Chip ref={ref} as="button" className="il-pick-btn" onClick={() => setOpen(o => !o)}>{options.find(o => o.id === value)?.label}</Chip>
      {open && <Menu anchor={ref.current} onClose={() => setOpen(false)} width={180}
        items={options.map(o => ({ id: o.id, label: o.label, checked: o.id === value, onSelect: () => onChange(o.id) }))} />}
    </div>
  )
}

export function Insights({ issues, state, onClose }) {
  const [measure, setMeasure] = useState('count')
  const [slice, setSlice] = useState('status')
  const [segment, setSegment] = useState('none')
  const [byName, setByName] = useState(false)
  const sliceMeta = SLICES.find(s => s.id === slice)
  const optMenu = useRef(null)
  const moreMenu = useRef(null)
  const [menu, setMenu] = useState(null)

  const counted = useMemo(() => measure === 'done' ? issues.filter(isClosed) : issues, [issues, measure])
  const groups = useMemo(() => {
    let g = groupIssues(counted, slice, state).map(x => ({ key: x.key, label: x.label, n: x.count, items: x.items }))
    if (byName) g = [...g].sort((a, b) => String(a.label).localeCompare(String(b.label)))
    else g = [...g].sort((a, b) => b.n - a.n)
    return g
  }, [counted, slice, state, byName])
  const segs = useMemo(() => segment === 'none' ? [] : groupIssues(counted, segment, state).map(x => ({ key: x.key, label: x.label })), [counted, segment, state])
  const total = counted.length
  const max = Math.max(1, ...groups.map(g => g.n))
  const measureLabel = MEASURES.find(m => m.id === measure).label

  const csv = () => {
    const text = [sliceMeta.label + ',' + measureLabel, ...groups.map(g => `${g.label},${g.n}`)].join('\n')
    copyWithToast(text, 'Copied as CSV')
  }

  return (
    <aside className="il-side" aria-label="Insights">
      <div className="il-ins-head">
        <div className="il-ins-title">{total ? `${total} ${total === 1 ? 'issue' : 'issues'}` : 'Insights'}</div>
        <IconButton ref={optMenu} icon="display" label="Chart options" size="sm" onClick={() => setMenu('opts')} pressed={menu === 'opts'} />
        <IconButton ref={moreMenu} icon="more" label="More" size="sm" onClick={() => setMenu('more')} pressed={menu === 'more'} />
      </div>
      {menu === 'opts' && <Menu anchor={optMenu.current} align="end" onClose={() => setMenu(null)} width={184} items={[
        { header: 'Sort by' },
        { id: 'count', label: 'Count', checked: !byName, onSelect: () => setByName(false) },
        { id: 'name', label: 'Name', checked: byName, onSelect: () => setByName(true) },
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
      <div className="il-chart">
        {total === 0 ? (
          <p className="il-chart-empty">{issues.length ? 'No completed issues to chart yet' : 'Charts fill in once this view has issues'}</p>
        ) : (
          <div className="il-bars">
            {groups.map(g => (
              <div key={g.key} className="il-bar-col" title={`${g.label}: ${g.n}`}>
                <span className="il-bar-n">{g.n}</span>
                <div className="il-bar" style={{ height: `${(g.n / max) * 100}%` }}>
                  {segment === 'none' ? <i style={{ background: RAMP[0], flex: 1 }} /> : segs.map((s, k) => {
                    const c = groupIssues(g.items, segment, state).find(x => x.key === s.key)?.count || 0
                    return c ? <i key={s.key} title={`${s.label}: ${c}`} style={{ background: RAMP[k % RAMP.length], flex: c }} /> : null
                  })}
                </div>
                <span className="il-bar-l">{g.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {segment !== 'none' && total > 0 && (
        <div className="il-legend">{segs.map((s, k) => <span key={s.key}><i style={{ background: RAMP[k % RAMP.length] }} />{s.label}</span>)}</div>
      )}
      {total > 0 && <div className="il-table">
        <div className="il-table-head"><span>{sliceMeta.label}</span><span>{measureLabel}</span></div>
        {groups.map(g => <div key={g.key} className="il-table-row"><span>{g.label}</span><span>{g.n}</span></div>)}
        <div className="il-table-row"><span>Across all {sliceMeta.plural}</span><span>{total}</span></div>
      </div>}
    </aside>
  )
}

export function Details({ issues, state, filters, onToggle }) {
  const [tab, setTab] = useState('labels')
  const rows = useMemo(() => {
    if (tab === 'labels') {
      const c = {}
      for (const i of issues) for (const l of i.labels || []) c[l] = (c[l] || 0) + 1
      return state.labels.filter(l => c[l.id]).map(l => ({ id: l.id, field: 'labels', label: l.name, n: c[l.id], lead: <span className="il-dot" style={{ background: l.color }} /> }))
    }
    if (tab === 'priority') {
      const c = {}
      for (const i of issues) c[i.priority || 'none'] = (c[i.priority || 'none'] || 0) + 1
      return ['urgent', 'high', 'medium', 'low', 'none'].filter(p => c[p]).map(p => ({ id: p, label: { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' }[p], n: c[p], lead: <PriorityIcon priority={p} /> }))
    }
    if (tab === 'projects') {
      const c = {}
      for (const i of issues) if (i.project) c[i.project] = (c[i.project] || 0) + 1
      return state.projects.filter(p => c[p.id]).map(p => ({ id: p.id, field: 'project', label: p.name, n: c[p.id], lead: <Icon name="project" /> }))
    }
    const c = {}
    for (const i of issues) c[i.team] = (c[i.team] || 0) + 1
    return state.teams.filter(t => c[t.id]).map(t => ({ id: t.id, label: t.name, n: c[t.id], lead: <Icon name={t.icon} /> }))
  }, [tab, issues, state])
  // priority and teams always have a row once there are issues
  const empty = !issues.length ? 'No issues in this view' : { labels: 'None of these issues have labels', projects: 'None of these issues are in a project' }[tab]
  return (
    <aside className="il-side" aria-label="Details">
      <Tabs className="il-detail-tabs" value={tab} onChange={setTab} tabs={[{ id: 'labels', label: 'Labels' }, { id: 'priority', label: 'Priority' }, { id: 'projects', label: 'Projects' }, { id: 'teams', label: 'Teams' }]} />
      {rows.length === 0 ? <div className="il-detail-empty">{empty}</div> : (
        <div className="il-detail-list">
          {rows.map(r => {
            const on = r.field && filters.find(f => f.field === r.field)?.values.includes(r.id)
            const Tag = r.field ? 'button' : 'div'
            return (
              <Tag key={r.id} className={'il-detail-row' + (r.field ? ' link' : '') + (on ? ' on' : '')} onClick={r.field ? () => onToggle(r.field, r.id) : undefined}>
                {r.lead}<span className="name">{r.label}</span><span className="n">{r.n}</span>
              </Tag>
            )
          })}
        </div>
      )}
    </aside>
  )
}
