import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Icon, IconButton, Menu, Sidebar, SidebarItem, Tooltip, useHotkey, usePopover } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { MODULES, type FactoryModule } from './modules.ts'
import { modulePath, type ModuleId } from './paths.ts'
import './frame.css'

type FrameProps = { project: Project; module: ModuleId; current: string | null; children: ReactNode }

export function FactoryFrame({ project, module, current, children }: FrameProps) {
  const active = MODULES.find(one => one.id === module)
  const here = `${project.id} ${module} ${current}`
  const [away, setAway] = useState<string | null>(null)
  const nav = useRef<HTMLElement>(null)
  const isAway = away === here
  const Aside = isAway ? undefined : active?.Aside
  useLayoutEffect(() => { if (isAway) nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus() }, [isAway])
  return (
    <>
      <Sidebar id="factory" label="Factory" navigation>
        <div className="side-head">
          <ProjectSwitcher project={project} module={module} />
          <CreateMenu project={project.id} />
        </div>
        {Aside && active ? (
          <>
            <SidebarItem className="fac-back" icon="back" aria-label={`${active.label}, back to the main menu`} onClick={() => setAway(here)}>{active.label}</SidebarItem>
            <Aside project={project} current={current} />
          </>
        ) : (
          <nav ref={nav} aria-label={project.name}>
            <SidebarItem icon="railSearch" keys="Mod K" onClick={() => actions.commandMenu?.()}>Search</SidebarItem>
            {(['start', 'work', 'setup'] as const).map(group => {
              const items = MODULES.filter(one => one.group === group)
              return !!items.length && <div key={group} className="fac-nav">{items.map(item => <ModuleLink key={item.id} item={item} project={project.id} active={item.id === module} onOpen={() => setAway(null)} />)}</div>
            })}
          </nav>
        )}
      </Sidebar>
      {MODULES.map(item => <ModuleKey key={item.id} item={item} project={project.id} />)}
      {children}
    </>
  )
}

const wholePage = { get current() { return document.body } }

function ModuleKey({ item, project }: { item: FactoryModule; project: string }) {
  useHotkey(item.key, () => navigate(modulePath(project, item.id)), { within: wholePage })
  return null
}

const noCount = (): number => 0

function ModuleLink({ item, project, active, onOpen }: { item: FactoryModule; project: string; active: boolean; onOpen: () => void }) {
  const useCount = item.useCount ?? noCount
  const count = useCount(project)
  return (
    <Tooltip label={`Go to ${item.label.toLowerCase()}`} keys={item.key.toUpperCase().replace(' ', ' then ')} side="right">
      <SidebarItem icon={item.icon} to={modulePath(project, item.id)} current={active} count={count} {...(item.countLabel && { countLabel: item.countLabel })} onClick={onOpen}>{item.label}</SidebarItem>
    </Tooltip>
  )
}

const CLOSED = new Set(['completed', 'canceled'])

function ProjectSwitcher({ project, module }: { project: Project; module: ModuleId }) {
  const menu = usePopover<HTMLElement>()
  const projects = useStore(s => s.projects)
  const shown = projects.filter(one => one.id === project.id || !CLOSED.has(one.status))
  return (
    <>
      <SidebarItem ref={menu.ref} className="fac-switch" icon="project" end={<Icon name="caretDown" className="chev" />} aria-haspopup="menu" aria-expanded={menu.open} aria-label={`Project: ${project.name}`} onClick={menu.toggle}>{project.name}</SidebarItem>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} width={280} label="Projects" search={shown.length > 6} placeholder="Find a project…" items={[
          ...shown.map(one => ({ id: one.id, label: one.name, icon: 'project', checked: one.id === project.id, onSelect: () => navigate(modulePath(one.id, module)) })),
          { separator: true },
          { id: 'new', label: 'New project…', icon: 'plus', onSelect: () => actions.newProject?.() },
          { id: 'open', label: 'Open project page', icon: 'arrowRight', onSelect: () => navigate(`/project/${project.id}`) },
        ]} />
      )}
    </>
  )
}

function CreateMenu({ project }: { project: string }) {
  const menu = usePopover<HTMLButtonElement>()
  const items = MODULES.flatMap(({ create, icon, id }) => create ? [{ id, label: create.label, icon, shortcut: create.shortcut.toUpperCase().replace(' ', ' then '), onSelect: () => create.run(project) }] : [])
  return (
    <>
      <IconButton ref={menu.ref} icon="plus" kind="tinted" label="New" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={240} label="New" items={items} />}
    </>
  )
}
