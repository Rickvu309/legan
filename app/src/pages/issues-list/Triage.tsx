import { useEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode, type Ref } from 'react'
import type { Issue, IssueFilter } from '../../../../shared/index.ts'
import {
  Avatar, Button, EmptyState, FilterBar, FilterMenu, Icon, IconButton, Inline, Menu, Panel, Popover, Row, Select, SelectionBar, Text,
  statusLabel, toast, useHotkey, usePerson,
} from '../../design-system/index.ts'
import { getRoute, navigate, useRoute } from '../../lib/router.ts'
import { update, useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { useWait } from '../../shell/wait/useWait.tsx'
import { availableTeam } from '../../lib/teamState.ts'
import { available } from '../../lib/available.ts'
import { IssuePage } from '../issue/IssuePage.tsx'
import { openDecline } from '../issue/TriageActions.tsx'
import { openFromList } from '../issue/issueNav.ts'
import { sendTestMessage } from '../settings/channels.ts'
import { KNOWN_SOURCES, TRIAGE, ago, defaultStatus, inTriage, nextPick, senderName, sourceOf, triageList, triageTeam } from '../../lib/triage.ts'
import { acceptIssues } from './triageActions.ts'
import { noAnchor } from './Parts.tsx'
import './triage.css'

type TriageRowProps = {
  issue: Issue
  current: boolean
  selected: boolean
  onOpen: (e: MouseEvent<HTMLElement>) => void
  onContext: (e: MouseEvent<HTMLDivElement>) => void
  onHover: () => void
  rowRef: Ref<HTMLDivElement>
}
type AvatarProps = ComponentProps<typeof Avatar>
type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]
type RowMenu = { anchor: ReturnType<typeof noAnchor>; ids: string[] }
type FieldOption = { value: string; label: string; icon: string }

const fullFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const ORDERS = [{ value: 'new', label: 'Newest' }, { value: 'old', label: 'Oldest' }]
const FIELDS: Record<string, { label: string; icon: string }> = { source: { label: 'Source', icon: 'mail' }, from: { label: 'From', icon: 'person' } }
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : word + 's'}`
const OR = new Intl.ListFormat('en', { type: 'disjunction' })
const labels = (kinds: readonly string[], list: Intl.ListFormat) => list.format(kinds.map(k => sourceOf(k).label))

function TriageRow({ issue, current, selected, onOpen, onContext, onHover, rowRef }: TriageRowProps) {
  const src = issue.source ? sourceOf(issue.source.kind) : null
  const creator = usePerson((src ? null : issue.creator) as string | undefined)
  const sender = src ? senderName(issue) : creator?.name
  const at = issue.source?.at
  return (
    <Row role="listitem" ref={rowRef} data-id={issue.id} className={'tri-row' + (current ? ' is-current' : '')} aria-current={current || undefined}
      selected={selected} onOpen={onOpen} onContextMenu={onContext} onMouseEnter={onHover}
      title={<>
        <span className="tri-row-title">{issue.title}</span>
        <span className="tri-row-meta">
          {src ? <Icon name={src.icon} /> : <Avatar person={creator as AvatarProps['person']} id={issue.creator as string | undefined} size={16} />}
          {sender
            ? <span className="tri-row-from" title={issue.source?.from}>{src ? `${src.label} from ${sender}` : sender}</span>
            : src && <span className="tri-row-from">{src.label}</span>}
        </span>
      </>}
      trailing={
        <span className="tri-row-side">
          <Text variant="id" tone="muted" className="id">{issue.id}</Text>
          {at && <time className="date" dateTime={at} title={fullFmt.format(new Date(at))}>{ago(at)}</time>}
        </span>
      } />
  )
}

export function Triage({ params }: { params: { id: string } }) {
  const teamId = params.id
  const team = useStore(s => s.teams.find(t => t.id === teamId && availableTeam(t)))
  const issues = useStore(s => s.issues)
  const channels = useStore(s => s.channels)
  const teams = useStore(s => s.teams)
  const favorites = useStore(s => s.favorites)
  const route = useRoute()
  const [order, setOrder] = useState('new')
  const [filters, setFilters] = useState<IssueFilter[]>([])
  const all = useMemo(() => inTriage(issues, teamId), [issues, teamId])
  const list = useMemo(() => triageList(issues, teamId, { order, filters }), [issues, teamId, order, filters])
  const ids = useMemo(() => list.map(i => i.id), [list])
  const [sel, setSel] = useState(() => new Set<string>())
  const [menu, setMenu] = useState<RowMenu | null>(null)
  const [pop, setPop] = useState<'filter' | 'display' | null>(null)
  const filterBtn = useRef<HTMLButtonElement>(null), displayBtn = useRef<HTMLButtonElement>(null)
  const hover = useRef<string | null>(null)
  const rows = useRef<Record<string, HTMLDivElement>>({})
  const base = `/team/${teamId}/triage`

  const here = route.path === base
  const picked = here && ids.includes(route.query['issue']!) ? route.query['issue']! : null
  const pick = (id: string | null | undefined, replace = true) => navigate(base + (id ? '?issue=' + id : ''), { replace })
  const before = useRef(ids)
  useEffect(() => {
    const wanted = here ? route.query['issue'] ?? null : null
    const next = nextPick(before.current, ids, wanted)
    before.current = ids
    if (here && next !== wanted) pick(next)
  }, [ids])
  const arrived = useRef(false)
  const detailPane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (arrived.current || !here || !ids.length) return
    arrived.current = true
    const side = detailPane.current && getComputedStyle(detailPane.current).display !== 'none'
    if (!route.query['issue'] && side) pick(ids[0])
  }, [here, ids])
  useEffect(() => {
    if ([...sel].some(id => !ids.includes(id))) setSel(new Set([...sel].filter(id => ids.includes(id))))
  }, [ids, sel])

  const previewing = !!picked && sel.size === 0
  const targets = (): string[] => sel.size ? ids.filter(id => sel.has(id)) : (picked ?? hover.current) ? [(picked ?? hover.current)!] : []
  const accept = (t = targets()) => { if (t.length) { acceptIssues(t); setSel(new Set()) } }
  const decline = (t = targets()) => { if (t.length) openDecline(t, () => setSel(new Set())) }
  const open = (id: string) => openFromList(id, { ids, to: getRoute().raw, crumbs: [{ label: team!.name, icon: team!.icon || 'teamClient', to: '/team/' + teamId }, { label: 'Triage' }] })
  const move = (dir: number) => {
    if (!ids.length) return
    const at = ids.indexOf(picked ?? hover.current ?? '')
    const next = ids[Math.min(ids.length - 1, Math.max(0, at < 0 ? (dir > 0 ? 0 : ids.length - 1) : at + dir))]!
    pick(next)
    rows.current[next]?.scrollIntoView({ block: 'nearest' })
  }
  const toggle = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  useHotkey('j|arrowdown', () => move(1))
  useHotkey('k|arrowup', () => move(-1))
  useHotkey('enter', () => picked && open(picked), { enabled: !!picked })
  useHotkey('x', () => { const id = picked ?? hover.current; if (id) toggle(id) })
  useHotkey('1|a', () => accept(), { enabled: !previewing })
  useHotkey('2', () => decline(), { enabled: !previewing })
  useHotkey('f', () => setPop('filter'))
  useHotkey('escape', () => { if (sel.size) setSel(new Set()); else if (picked) pick(null) })

  const wait = useWait(teamId, !!team)
  if (!team) {
    return wait ?? <Panel title="Triage"><EmptyState title="Team not found" text="This team was moved or never existed." action={<Button kind="primary" onClick={() => navigate('/teams')}>All teams</Button>} /></Panel>
  }

  const fav = favorites.some(f => f.kind === 'team-triage' && f.id === teamId)
  const toggleFav = () => {
    update(s => ({ favorites: fav ? s.favorites.filter(f => !(f.kind === 'team-triage' && f.id === teamId)) : [...s.favorites, { kind: 'team-triage', id: teamId, label: team.name + ' triage' }] }))
    toast(fav ? 'Removed from favorites' : 'Added to favorites')
  }

  const toggleFilter = (field: string, value: string) => setFilters(cur => {
    const f = cur.find(x => x.field === field)
    if (!f) return [...cur, { field, values: [value] }]
    const values = f.values.includes(value) ? f.values.filter(v => v !== value) : [...f.values, value]
    return values.length ? cur.map(x => x === f ? { ...f, values } : x) : cur.filter(x => x !== f)
  })
  const senders = [...new Map(all.filter(i => i.source?.from).map((i): [string, string] => [i.source!.from, senderName(i)])).entries()]
  const options: Record<string, FieldOption[]> = {
    source: [...new Set([...KNOWN_SOURCES, ...all.map(i => i.source?.kind).filter(Boolean)])].map(sourceOf).map(({ id, label, icon }) => ({ value: id, label, icon })),
    from: senders.map(([value, label]) => ({ value, label, icon: 'person' })),
  }
  const fields = Object.entries(FIELDS).map(([id, field]) => ({
    id, ...field, search: id === 'from',
    options: options[id]!.map(o => ({ ...o, checked: !!filters.find(f => f.field === id)?.values.includes(o.value) })),
  }))
  const shown = filters.map(f => {
    const names = f.values.map(v => options[f.field]!.find(o => o.value === v)?.label ?? v)
    return { id: f.field, field: FIELDS[f.field]!.label, fieldIcon: FIELDS[f.field]!.icon, operator: f.not ? 'is not' : 'is', value: names.join(', ') }
  })

  const firstRunFor = (feeding: string[] | null | undefined) => {
    const kinds = feeding?.length ? feeding : KNOWN_SOURCES
    return (
      <EmptyState illustration="issues" variant="feature" title="No requests yet"
        text={`${labels(kinds, OR)} requests land here to accept or decline.`}
        action={!feeding ? null
          : !feeding.length ? KNOWN_SOURCES.map(kind => (
            <Button key={kind} icon={sourceOf(kind).icon} onClick={() => navigate('/bot/' + kind)}>Connect {sourceOf(kind).label}</Button>
          ))
          : available('localChannels') ? <Button kind="primary" onClick={() => sendTestMessage(feeding[0] as Parameters<typeof sendTestMessage>[0])}>Send a test message</Button>
          : <Button kind="primary" onClick={() => navigate('/bot/' + feeding[0])}>{sourceOf(feeding[0]).label} settings</Button>} />
    )
  }
  const Feeding = actions.FeedingChannels
  const firstRun = Feeding
    ? <Feeding teamId={teamId}>{firstRunFor as (channels: unknown) => ReactNode}</Feeding>
    : firstRunFor(Object.entries(channels).filter(([, ch]) => ch.status === 'connected' && triageTeam(ch, teams)?.id === teamId).map(([kind]) => kind))
  const createTriage = () => actions.newIssue?.({ team: teamId, status: TRIAGE })
  const detail = !all.length ? firstRun
    : sel.size > 0 ? <EmptyState illustration="inbox" variant="compact" title={plural(sel.size, 'issue') + ' selected'} />
    : picked ? <IssuePage as="section" params={{ id: picked }} actions={<IconButton className="tri-back" icon="arrowLeft" label="Back to Triage" onClick={() => pick(null)} />} />
    : (
      <EmptyState illustration="inbox" variant="compact" title={list.length ? plural(list.length, 'issue') + ' to triage' : 'No matching issues'}
        action={list.length ? <Button size="sm" icon="plus" onClick={createTriage}>Create triage issue</Button>
          : <Button size="sm" onClick={() => setFilters([])}>Clear filters</Button>} />
    )

  const rowMenu = (t: string[]): MenuItem[] => [
    { id: 'accept', label: `Accept to ${statusLabel(defaultStatus(team))}`, icon: 'check', shortcut: '1', onSelect: () => accept(t) },
    { id: 'decline', label: 'Decline…', icon: 'close', shortcut: '2', onSelect: () => decline(t) },
    { separator: true },
    { id: 'open', label: 'Open issue', icon: 'issues', onSelect: () => open(t[0]!), disabled: t.length > 1 },
  ]
  const title = (
    <>
      <span className="tri-title"><Icon name={team.icon || 'teamClient'} size={16} /><span>Triage</span></span>
      <IconButton icon="star" className={'star' + (fav ? ' on' : '')} label={fav ? 'Remove from favorites' : 'Add to favorites'} onClick={toggleFav} />
    </>
  )
  const tools = (
    <Inline gap={1}>
      <IconButton ref={filterBtn} icon="filter" label="Filter" keys="F" pressed={pop === 'filter' || filters.length > 0} onClick={() => setPop(p => p === 'filter' ? null : 'filter')} />
      <IconButton ref={displayBtn} icon="display" label="Display options" pressed={pop === 'display'} onClick={() => setPop(p => p === 'display' ? null : 'display')} />
    </Inline>
  )

  return (
    <Panel title={title} actions={tools} className="tri-page" bodyClassName="tri-body"
      data-picked={previewing || undefined} data-empty={!all.length || undefined} data-no-match={(all.length > 0 && !list.length) || undefined}>
      <div className="tri-list-pane" onMouseLeave={() => { hover.current = null }}>
        {filters.length > 0 && (
          <FilterBar className="tri-filters" filters={shown} availableFilters={fields} onAdd={(_, def, option) => toggleFilter(def.id, option!.value as string)}
            onRemove={field => setFilters(cur => cur.filter(f => f.field !== field))}
            onToggleOperator={(field, op) => setFilters(cur => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f))}
            onClear={() => setFilters([])} />
        )}
        <div role="list" aria-label="Triage">
          {list.map(issue => (
            <TriageRow key={issue.id} issue={issue} current={picked === issue.id} selected={sel.has(issue.id)}
              rowRef={el => { if (el) rows.current[issue.id] = el; else delete rows.current[issue.id] }}
              onOpen={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) { e.preventDefault(); toggle(issue.id) } else pick(issue.id, false) }}
              onHover={() => { hover.current = issue.id }}
              onContext={e => { e.preventDefault(); setMenu({ anchor: noAnchor(e.clientX, e.clientY), ids: sel.has(issue.id) ? ids.filter(id => sel.has(id)) : [issue.id] }) }} />
          ))}
        </div>
      </div>
      <div ref={detailPane} className="tri-detail">{detail}</div>
      <SelectionBar count={sel.size} onClear={() => setSel(new Set())} actions={[
        { id: 'accept', label: 'Accept', icon: 'check', shortcut: '1', onClick: () => accept() },
        { id: 'decline', label: 'Decline', icon: 'close', shortcut: '2', onClick: () => decline() },
      ]} />
      {menu && <Menu anchor={menu.anchor} onClose={() => setMenu(null)} width={220} items={rowMenu(menu.ids)} />}
      {pop === 'filter' && <FilterMenu anchor={filterBtn.current} onClose={() => setPop(null)} align="start"
        placeholder="Add filter…" searchShortcut="F" availableFilters={fields} onAdd={(_, def, option) => toggleFilter(def.id, option!.value as string)} />}
      {pop === 'display' && (
        <Popover anchor={displayBtn.current} onClose={() => setPop(null)} align="start" width={302} label="Display options">
          <div className="dpop">
            <div className="dpop-section">
              <div className="dpop-row">
                <span className="dpop-row-label">Ordering</span>
                <Select size="sm" value={order} options={ORDERS} onChange={setOrder} ariaLabel="Ordering" />
              </div>
            </div>
          </div>
        </Popover>
      )}
    </Panel>
  )
}
