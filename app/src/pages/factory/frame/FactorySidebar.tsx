import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Icon, Sidebar, SidebarItem, Tooltip } from '../../../design-system/index.ts'
import { actions } from '../../../shell/actions.ts'
import { SIDEBARS } from '../../../shell/home.ts'
import { ModuleMenu } from './ModuleMenu.tsx'
import { MODULES, type FactoryModule } from './modules.ts'
import { modulePath, spoken, TASK_APP, type ModuleId } from './paths.ts'
import { Notifications, PersonBar } from './PersonBar.tsx'
import { ProjectSwitcher } from './ProjectSwitcher.tsx'
import './frame.css'

const FIRST_ROWS = ['[role=treeitem]:not(.tree-section)', 'a.nav-item', 'button']

type SidebarProps = {
  project: Project
  module: ModuleId
  current: string | null
  waiting: Partial<Record<ModuleId, number>>
  main: boolean
  entering: RefObject<ModuleId | null>
  onMain: () => void
  onOpen: (id: ModuleId) => void
  onLink: (id: ModuleId) => void
  modules?: readonly FactoryModule[]
}

export function FactorySidebar({ project, module, current, waiting, main, entering, onMain, onOpen, onLink, modules = MODULES }: SidebarProps) {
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
  const [home, ...start] = modules.filter(one => one.group === 'start')
  const link = (item: FactoryModule) => <ModuleLink key={item.id} item={item} project={project.id} active={item.id === module} waiting={waiting[item.id]} onLink={onLink} />
  return (
    <Sidebar {...SIDEBARS.factory} label="Factory" navigation toggle>
      <div className="side-head">
        <ProjectSwitcher project={project} module={module} />
        <Notifications project={project.id} />
      </div>
      <SidebarItem className="fac-search" icon="railSearch" keys="Mod K" onClick={() => actions.commandMenu?.()}>Search</SidebarItem>
      <div className="fac-above">{home && link(home)}</div>
      {drilled && active && <ModuleMenu modules={modules} current={active} onOpen={onOpen} onBack={onMain} />}
      <div ref={list} className="fac-scroll scroll-fade" key={drilled ? module : 'main'}>
        {Aside ? <Aside project={project} current={current} /> : (
          <nav aria-label={project.name}>
            <div className="fac-nav">{start.map(link)}</div>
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

function ModuleLink({ item, project, active, waiting, onLink }: { item: FactoryModule; project: string; active: boolean; waiting: number | undefined; onLink: (id: ModuleId) => void }) {
  return (
    <Tooltip label={`Go to ${item.label.toLowerCase()}`} keys={spoken(item.key)} side="right">
      <SidebarItem icon={item.icon} to={modulePath(project, item.id)} current={active} className={item.Aside ? 'fac-drills' : ''} {...(waiting && { count: waiting, countLabel: 'need you' })}
        end={item.Aside && <Icon name="chevronRight" size={12} className="fac-into" />} onClick={() => onLink(item.id)}>{item.label}</SidebarItem>
    </Tooltip>
  )
}
