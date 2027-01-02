import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Icon, IconButton, Sidebar, SidebarItem, Tooltip, useHotkey } from '../../../design-system/index.ts'
import { AccountBar } from '../../../shell/AccountBar.tsx'
import { actions } from '../../../shell/actions.ts'
import { SIDEBARS } from '../../../shell/home.ts'
import { thingsIn, waitingIn, type HomeRow } from '../home/home.ts'
import { FoundSpecs, PLAIN_VIEW, SpecFilter } from '../docs/tree/FoundSpecs.tsx'
import { officeOpen } from '../../../lib/available.ts'
import { useStore } from '../../../lib/store.ts'
import { ModuleMenu } from './ModuleMenu.tsx'
import { moduleOrder } from './moduleOrder.ts'
import type { FactoryModule } from './modules.ts'
import { modulePath, spoken, TASK_APP, TASK_NAME, type ModuleId } from './paths.ts'
import { NeedsYou } from './NeedsYou.tsx'
import { Notifications } from './Notifications.tsx'
import { ProjectSwitcher } from './ProjectSwitcher.tsx'
import './frame.css'

const FIRST_ROWS = ['[role=treeitem]:not(.tree-section)', 'a.nav-item', 'button']

const SECOND_LEVEL = '.fac-back, .fac-find, .fac-scroll'
const TOP_ROW = '.nav-item, [role=treeitem][aria-level="1"]:not([aria-expanded=true])'

type SidebarProps = {
  project: Project
  module: ModuleId
  current: string | null
  waiting: readonly HomeRow[]
  running: number
  main: boolean
  entering: RefObject<ModuleId | null>
  onMain: () => void
  onOpen: (id: ModuleId) => void
  onLink: (id: ModuleId) => void
  modules: readonly FactoryModule[]
}

export function FactorySidebar({ project, module, current, waiting, running, main, entering, onMain, onOpen, onLink, modules }: SidebarProps) {
  const list = useRef<HTMLDivElement>(null)
  const office = useStore(officeOpen)
  const { visible } = moduleOrder(modules, project.factoryModules)
  const active = modules.find(one => one.id === module)
  const Aside = main || (active?.listsInPage && !current) ? undefined : active?.Aside
  const drilled = !!Aside
  useLayoutEffect(() => {
    const side = list.current?.parentElement
    if (main) (side?.querySelector<HTMLElement>('.nav-item[aria-current="page"]') ?? side?.querySelector<HTMLElement>('.fac-above .nav-item'))?.focus()
  }, [main])
  useLayoutEffect(() => {
    if (entering.current !== module) return
    entering.current = null
    if (!drilled) return
    FIRST_ROWS.map(row => list.current?.querySelector<HTMLElement>(row)).find(Boolean)?.focus({ preventScroll: true })
  }, [entering, module, drilled, current])
  const specs = drilled ? active?.specs : undefined
  const [view, setView] = useState(PLAIN_VIEW)
  const [filtering, setFiltering] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const changed = view.order !== 'tree' || !!view.title.trim()
  const closeFilter = () => {
    setFiltering(false)
    setView(PLAIN_VIEW)
    opener.current?.focus()
  }
  useHotkey('escape', () => {
    if (!document.activeElement?.closest(SECOND_LEVEL)) return
    if (filtering) closeFilter()
    else onMain()
  }, { enabled: drilled, fallback: true })
  const leaveByArrow = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowLeft' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !drilled || filtering) return
    if (!(event.target as HTMLElement).matches(TOP_ROW)) return
    event.preventDefault()
    event.stopPropagation()
    onMain()
  }
  useEffect(() => {
    setView(PLAIN_VIEW)
    setFiltering(false)
  }, [project.id, module])
  const counts = useMemo(() => waitingIn(waiting), [waiting])
  const work = visible.filter(one => one.group === 'work')
  const link = (item: FactoryModule) => <ModuleLink key={item.id} item={item} project={project.id} active={item.id === module} waiting={item.id === 'agents' ? undefined : counts[item.id]} running={item.id === 'agents' ? running : undefined} onLink={onLink} />
  return (
    <Sidebar {...SIDEBARS.factory} label="Factory" navigation toggle>
      <div className="side-head">
        <ProjectSwitcher project={project} module={module} />
        <Notifications project={project.id} />
      </div>
      <div className="fac-search-row">
        <SidebarItem className="fac-search" icon="railSearch" keys="Mod K" onClick={() => actions.commandMenu?.()}>Search</SidebarItem>
        {specs && <IconButton ref={opener} kind="secondary" icon="filter" label="View and filter" aria-expanded={filtering} pressed={changed} onClick={() => setFiltering(!filtering)} />}
      </div>
      <div className="fac-above">
        {visible.filter(one => one.group === 'top').map(link)}
        <NeedsYou project={project.id} rows={waiting} nameOf={id => modules.find(one => one.id === id)?.label} />
        {visible.filter(one => one.group === 'start').map(link)}
      </div>
      {drilled && active && <ModuleMenu modules={visible} current={active} running={running} waiting={thingsIn(waiting)} onNeeds={() => document.querySelector<HTMLElement>('.fac-needs')?.click()} onOpen={onOpen} onBack={onMain} />}
      {specs && filtering && <SpecFilter view={view} onChange={setView} onClose={closeFilter} />}
      <div ref={list} className="fac-scroll scroll-fade" key={drilled ? module : 'main'} data-escape-passes={drilled || undefined} onKeyDownCapture={leaveByArrow}>
        {specs && changed ? <FoundSpecs kind={specs} project={project.id} current={current} view={view} onClear={() => setView({ ...view, title: '' })} /> : Aside ? <Aside project={project} current={current} /> : (
          <nav aria-label={project.name}>
            {work.length > 0 && <div className="fac-nav">{work.map(link)}</div>}
          </nav>
        )}
      </div>
      <div className="fac-below">
        {!drilled && <div>
          {visible.filter(one => one.group === 'setup').map(link)}
          {office && <SidebarItem icon="openOut" to={TASK_APP}>{TASK_NAME}</SidebarItem>}
        </div>}
        <AccountBar />
      </div>
    </Sidebar>
  )
}

function ModuleLink({ item, project, active, waiting, running, onLink }: { item: FactoryModule; project: string; active: boolean; waiting: number | undefined; running: number | undefined; onLink: (id: ModuleId) => void }) {
  return (
    <Tooltip label={`Go to ${item.label.toLowerCase()}`} keys={spoken(item.key)} side="right">
      <SidebarItem icon={item.icon} to={modulePath(project, item.id)} current={active} className={[item.Aside && 'fac-drills', waiting && 'fac-asks'].filter(Boolean).join(' ')}
        {...(waiting ? { count: waiting, countLabel: waiting === 1 ? 'needs you' : 'need you' } : running && { count: running, countLabel: 'running' })}
        end={item.Aside && <Icon name="chevronRight" size={12} className="fac-into" />} onClick={() => onLink(item.id)}>{item.label}</SidebarItem>
    </Tooltip>
  )
}
