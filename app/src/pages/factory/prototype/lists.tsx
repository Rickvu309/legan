import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Chip, Crumbs, EmptyState, GroupHead, Icon, IconButton, Panel, Row, SkeletonRow, Tabs, useHotkey } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { GROUPS, STAGES, SpecMark, StageMark, pathOf, specWords, tabPath, type Tab } from './kit.tsx'
import { day, useWorld } from './state.tsx'
import { PROJECT } from './world.ts'

type Item = { key: string; title: string; mark: ReactNode; chips: ReactNode; words: string; date: string; group?: string }

const NEW: Record<Tab, string> = { requirements: 'New requirement', blueprints: 'New blueprint', 'work-orders': 'New work order' }
const NAME: Record<Tab, string> = { requirements: 'Requirements', blueprints: 'Blueprints', 'work-orders': 'Work orders' }

function useItems(tab: Tab): Item[] {
  const { world } = useWorld()
  return useMemo(() => {
    if (tab === 'requirements') return world.requirements.map(r => {
      const used = world.blueprints.filter(b => b.requirements.includes(r.id))
      return { key: r.key, title: r.title, mark: null, words: specWords(r), date: day(r.updatedAt!), chips: <>
        {r.criteria.length > 0 && <Chip>{r.criteria.length} {r.criteria.length === 1 ? 'criterion' : 'criteria'}</Chip>}
        {used.map(b => <Chip key={b.id}>{b.key}</Chip>)}
      </> }
    })
    if (tab === 'blueprints') return world.blueprints.map(b => ({
      key: b.key, title: b.title, mark: <SpecMark record={b} />, words: specWords(b), date: day(b.updatedAt!),
      chips: b.requirements.map(id => <Chip key={id}>{world.requirements.find(r => r.id === id)?.key}</Chip>),
    }))
    return world.orders.map(o => ({
      key: o.key, title: o.title, mark: <StageMark stage={o.stage} />, words: STAGES[o.stage].words, date: day(o.updatedAt!), group: STAGES[o.stage].group, chips: <>
        {o.pins && <Chip>{world.blueprints.find(b => b.id === o.pins!.blueprint.id)?.key}</Chip>}
        {o.attempts > 1 && <Chip>Attempt {o.attempts}</Chip>}
      </>,
    }))
  }, [world, tab])
}

function Empty({ tab, onNew }: { tab: Tab; onNew: (tab: Tab) => void }) {
  const { world } = useWorld()
  const first = tab === 'blueprints' && !world.requirements.length
  const approve = tab === 'work-orders' && !world.blueprints.some(b => b.approved)
  const text = first ? 'Start with a requirement. A blueprint is written for one or more of them.'
    : approve ? 'Approve a blueprint first. A work order is built from an approved revision.'
      : tab === 'requirements' ? 'A requirement says what the software should do and how you will know it works.'
        : tab === 'blueprints' ? 'A blueprint says how a requirement will be built. You approve it before work starts.'
          : 'A work order is one piece of a blueprint that an agent can build and you can check.'
  return (
    <EmptyState variant="compact" illustration="issues" title={`No ${NAME[tab].toLowerCase()} yet`} text={text}>
      {approve ? <Button kind="primary" onClick={() => navigate(tabPath('blueprints'))}>See blueprints</Button>
        : <Button kind="primary" onClick={() => onNew(first ? 'requirements' : tab)}>{NEW[first ? 'requirements' : tab]}</Button>}
    </EmptyState>
  )
}

export function ProjectTabs({ tab, onNew }: { tab: Tab; onNew: (tab: Tab) => void }) {
  const { world, change } = useWorld()
  const items = useItems(tab)
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => { tabs.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' }) }, [tab])
  const [shut, setShut] = useState<string[]>([])
  const [at, setAt] = useState(-1)
  const flat = tab !== 'work-orders'
  const groups = flat ? [{ name: '', items }] : GROUPS.map(name => ({ name, items: items.filter(i => i.group === name) })).filter(g => g.items.length)
  const shown = groups.flatMap(g => shut.includes(g.name) ? [] : g.items)
  useHotkey('j|arrowdown', () => setAt(i => Math.min(shown.length - 1, i + 1)))
  useHotkey('k|arrowup', () => setAt(i => Math.max(0, i - 1)))
  useHotkey('enter|o', () => { const item = shown[at]; if (item) navigate(pathOf(tab, item.key)) }, { enabled: at >= 0 })
  const row = (item: Item) => (
    <Row key={item.key} className="pf-row" focused={shown[at]?.key === item.key} title={item.title} to={pathOf(tab, item.key)}
      leading={<><span className="type-id pf-key">{item.key}</span>{item.mark}</>}
      trailing={<span className="pf-row-end"><span className="pf-chips">{item.chips}</span><span className="pf-words">{item.words}</span><span className="date">{item.date}</span></span>} />
  )
  const list = world.load === 'loading' ? <div role="status" aria-label={`Loading ${NAME[tab].toLowerCase()}`}>{Array.from({ length: 6 }, (_, i) => <SkeletonRow key={i} />)}</div>
    : world.load === 'failed' ? (
      <EmptyState variant="compact" title={`${NAME[tab]} didn’t load`} text="Check your connection, then try again.">
        <Button kind="primary" onClick={() => change(w => ({ ...w, load: 'ready' }))}>Try again</Button>
      </EmptyState>
    ) : !items.length ? <Empty tab={tab} onNew={onNew} />
      : groups.map(g => (
        <div key={g.name} role="group" aria-label={g.name || NAME[tab]}>
          {g.name && <GroupHead label={g.name} count={g.items.length} open={!shut.includes(g.name)} onToggle={() => setShut(s => s.includes(g.name) ? s.filter(x => x !== g.name) : [...s, g.name])} />}
          {!shut.includes(g.name) && g.items.map(row)}
        </div>
      ))
  return (
    <Panel className="pf-project" title={<Crumbs items={[{ label: 'Projects', to: tabPath('requirements') }, { label: <span className="ws-crumb"><Icon name="project" size={16} style={{ color: PROJECT.color }} /><span className="ws-crumb-name">{PROJECT.name}</span></span> }]} after={<IconButton icon="star" label="Add to favorites" />} />}
      toolbar={<>
        <div ref={tabs} className="pf-tabs"><Tabs label="Project" value={tab} onChange={t => { setAt(-1); navigate(tabPath((t in NEW ? t : 'requirements') as Tab)) }}
          tabs={[{ id: 'overview', label: 'Overview' }, { id: 'activity', label: 'Activity' }, { id: 'issues', label: 'Issues' }, { id: 'requirements', label: 'Requirements' }, { id: 'blueprints', label: 'Blueprints' }, { id: 'work-orders', label: 'Work orders' }]} /></div>
        <div className="panel-tool-group">
          <Button kind="secondary" icon="plus" className="pf-new" onClick={() => onNew(tab)}><span>{NEW[tab]}</span></Button>
          <AgentButton className="pf-agent" />
        </div>
      </>}>
      <div className="pf-list">{list}</div>
    </Panel>
  )
}
