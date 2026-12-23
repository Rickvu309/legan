import type { Project } from '../../../../../shared/index.ts'
import { Icon, Menu, SidebarItem, useHasRail, usePopover } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { modulePath, type ModuleId } from './paths.ts'

const CLOSED = new Set(['completed', 'canceled'])
const SEARCH_FROM = 9

export function ProjectSwitcher({ project, module }: { project: Project; module: ModuleId }) {
  const menu = usePopover<HTMLElement>()
  const rail = useHasRail()
  const projects = useStore(s => s.projects)
  const workspace = useStore(s => s.workspace.name)
  const shown = projects.filter(one => one.id === project.id || !CLOSED.has(one.status))
  const home = (id: string) => navigate(modulePath(id))
  return (
    <>
      <SidebarItem ref={menu.ref} className="fac-switch" end={<Icon name="caretDown" className="chev" />} aria-haspopup="menu" aria-expanded={menu.open} aria-label={`Project: ${project.name}`}
        onClick={event => {
          event.stopPropagation()
          menu.toggle()
        }}>{project.name}</SidebarItem>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} width={280} label="Projects" search={shown.length >= SEARCH_FROM} placeholder="Find a project…" items={[
          { header: workspace },
          ...shown.map(one => ({ id: one.id, label: one.name, icon: 'project', radio: true, checked: one.id === project.id, onSelect: () => navigate(modulePath(one.id, module)) })),
          { separator: true },
          { id: 'new', label: 'New project…', icon: 'plus', onSelect: () => actions.newProject?.({ onCreated: home }) },
          ...(rail ? [{ id: 'open', label: 'Project page', icon: 'arrowRight', onSelect: () => navigate(`/project/${project.id}`) }] : []),
        ]} />
      )}
    </>
  )
}
