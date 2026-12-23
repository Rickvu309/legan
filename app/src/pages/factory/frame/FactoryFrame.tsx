import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { IconButton, Menu, Sidebar, SidebarItem, Tooltip, useHotkey, usePopover } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { actions } from '../../../shell/actions.ts'
import { FACTORY, FACTORY_SIDEBAR_SIZE } from '../../../shell/home.ts'
import { needsYou, waitingIn } from '../home/home.ts'
import { useFacts } from '../home/useFacts.ts'
import { MODULES, type FactoryModule } from './modules.ts'
import { createIn, modulePath, spoken, type ModuleId } from './paths.ts'
import { Notifications, PersonBar } from './PersonBar.tsx'
import { ProjectSwitcher } from './ProjectSwitcher.tsx'
import './frame.css'

type FrameProps = { project: Project; module: ModuleId; section?: string | null; current: string | null; children: ReactNode }

export function FactoryFrame({ project, module, section = null, current, children }: FrameProps) {
  const facts = useFacts(project.id)
  const waiting = useMemo(() => waitingIn(needsYou(facts)), [facts])
  const active = MODULES.find(one => one.id === module)
  const here = `${project.id} ${module} ${current}`
  const [away, setAway] = useState<string | null>(null)
  const nav = useRef<HTMLElement>(null)
  const isAway = away === here
  const Aside = isAway || (active?.listsInPage && !current) ? undefined : active?.Aside
  useLayoutEffect(() => { if (isAway) nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus() }, [isAway])
  return (
    <>
      <Sidebar id={FACTORY} label="Factory" navigation toggle {...FACTORY_SIDEBAR_SIZE}>
        <div className="side-head">
          <ProjectSwitcher project={project} module={module} />
          <CreateMenu project={project.id} />
          <Notifications project={project.id} />
        </div>
        <SidebarItem className="fac-search" icon="railSearch" keys="Mod K" onClick={() => actions.commandMenu?.()}>Search</SidebarItem>
        {Aside && active ? (
          <>
            <SidebarItem className="fac-back" icon="back" aria-label={`${active.label}, back to the main menu`}
              onClick={event => {
                event.stopPropagation()
                setAway(here)
              }}>{active.label}</SidebarItem>
            <div className="fac-scroll"><Aside project={project} current={current} /></div>
          </>
        ) : (
          <nav ref={nav} className="fac-scroll" aria-label={project.name}>
            {(['start', 'work'] as const).map(group => {
              const items = MODULES.filter(one => one.group === group)
              return !!items.length && <div key={group} className="fac-nav">{items.map(item => <ModuleLink key={item.id} item={item} project={project.id} active={item.id === module} waiting={waiting[item.id]} onOpen={() => setAway(null)} />)}</div>
            })}
          </nav>
        )}
        <div className="fac-below">
          {!Aside && <div>
            {MODULES.filter(one => one.group === 'setup').map(item => <ModuleLink key={item.id} item={item} project={project.id} active={item.id === module} waiting={undefined} onOpen={() => setAway(null)} />)}
            <SidebarItem icon="openOut" to="/workspace">Task app</SidebarItem>
          </div>}
          <PersonBar />
        </div>
      </Sidebar>
      {MODULES.map(item => <ModuleKey key={item.id} item={item} project={project.id} />)}
      <CreateKey module={module} section={section} project={project.id} />
      {children}
    </>
  )
}

const wholePage = { get current() { return document.body } }

function CreateKey({ module, section, project }: { module: ModuleId; section: string | null; project: string }) {
  useHotkey('c', () => createIn(MODULES, module, section)?.run(project), { within: wholePage })
  return null
}

function ModuleKey({ item, project }: { item: FactoryModule; project: string }) {
  useHotkey(item.key, () => navigate(modulePath(project, item.id)), { within: wholePage })
  useHotkey(item.create?.shortcut ?? '', () => item.create?.run(project), { within: wholePage, enabled: !!item.create })
  return null
}

function ModuleLink({ item, project, active, waiting, onOpen }: { item: FactoryModule; project: string; active: boolean; waiting: number | undefined; onOpen: () => void }) {
  return (
    <Tooltip label={`Go to ${item.label.toLowerCase()}`} keys={spoken(item.key)} side="right">
      <SidebarItem icon={item.icon} to={modulePath(project, item.id)} current={active} {...(waiting && { count: waiting, countLabel: 'need you' })} onClick={onOpen}>{item.label}</SidebarItem>
    </Tooltip>
  )
}

function CreateMenu({ project }: { project: string }) {
  const menu = usePopover<HTMLButtonElement>()
  const items = MODULES.flatMap(({ create, icon, id }) => create ? [{ id, label: create.label, icon, shortcut: spoken(create.shortcut), onSelect: () => create.run(project) }] : [])
  return (
    <>
      <IconButton ref={menu.ref} icon="plus" kind="tinted" label="New" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={240} label="New" items={items} />}
    </>
  )
}
