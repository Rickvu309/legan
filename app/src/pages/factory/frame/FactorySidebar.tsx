import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Icon, Sidebar, SidebarItem, Tooltip } from '../../../design-system/index.ts'
import { actions } from '../../../shell/actions.ts'
import { SIDEBARS } from '../../../shell/home.ts'
import { thingsIn, waitingIn, type HomeRow } from '../home/home.ts'
import { ModuleMenu } from './ModuleMenu.tsx'
import { MODULES, type FactoryModule } from './modules.ts'
import { modulePath, spoken, TASK_APP, type ModuleId } from './paths.ts'
import { NeedsYou } from './NeedsYou.tsx'
import { Notifications, PersonBar } from './PersonBar.tsx'
import { ProjectSwitcher } from './ProjectSwitcher.tsx'
import './frame.css'

const FIRST_ROWS = ['[role=treeitem]:not(.tree-section)', 'a.nav-item', 'button']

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
  modules?: readonly FactoryModule[]
}

export function FactorySidebar({ project, module, current, waiting, running, main, entering, onMain, onOpen, onLink, modules = MODULES }: SidebarProps) {
  const list = useRef<HTMLDivElement>(null)
  const active = modules.find(one => one.id === module)
  const Aside = main || (active?.listsInPage && !current) ? undefined : active?.Aside
  const drilled = !!Aside
  useLayoutEffect(() => { if (main) list.current?.parentElement?.querySelector<HTMLElement>('.nav-item[aria-current="page"]')?.focus() }, [main])
  useLayoutEffect(() => {
    if (entering.current !== module) return
    entering.current = null
    if (!drilled) return
    FIRST_ROWS.map(row => list.current?.querySelector<HTMLElement>(row)).find(Boolean)?.focus({ preventScroll: true })
  }, [entering, module, drilled, current])
  const counts = useMemo(() => waitingIn(waiting), [waiting])
  const link = (item: FactoryModule) => <ModuleLink key={item.id} item={item} project={project.id} active={item.id === module} waiting={item.id === 'agents' ? undefined : counts[item.id]} running={item.id === 'agents' ? running : undefined} onLink={onLink} />
  return (
    <Sidebar {...SIDEBARS.factory} label="Factory" navigation toggle>
      <div className="side-head">
        <ProjectSwitcher project={project} module={module} />
        <Notifications project={project.id} />
      </div>
      <SidebarItem className="fac-search" icon="railSearch" keys="Mod K" onClick={() => actions.commandMenu?.()}>Search</SidebarItem>
      <div className="fac-above">
        {modules.filter(one => one.group === 'top').map(link)}
        <NeedsYou project={project.id} rows={waiting} nameOf={id => modules.find(one => one.id === id)?.label} />
      </div>
      {drilled && active && <ModuleMenu modules={modules} current={active} running={running} waiting={thingsIn(waiting)} onNeeds={() => document.querySelector<HTMLElement>('.fac-needs')?.click()} onOpen={onOpen} onBack={onMain} />}
      <div ref={list} className="fac-scroll scroll-fade" key={drilled ? module : 'main'}>
        {Aside ? <Aside project={project} current={current} /> : (
          <nav aria-label={project.name}>
            <div className="fac-nav">{modules.filter(one => one.group === 'start').map(link)}</div>
            <div className="fac-nav">{modules.filter(one => one.group === 'work').map(link)}</div>
          </nav>
        )}
      </div>
      <div className="fac-below">
        {!drilled && <div>
          {modules.filter(one => one.group === 'setup').map(link)}
          <SidebarItem icon="openOut" to={TASK_APP}>Task app</SidebarItem>
        </div>}
        <PersonBar />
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
