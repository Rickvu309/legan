import type { Project } from '../../../../../shared/index.ts'
import { Button, LeganLogo, Menu, SidebarItem, usePopover } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { isOpen, modulePath, type ModuleId } from './paths.ts'

export function ProjectSwitcher({ project, module }: { project: Project; module: ModuleId }) {
  const menu = usePopover<HTMLElement>()
  const projects = useStore(s => s.projects)
  const workspace = useStore(s => s.workspace.name)
  const members = useStore(s => s.people.length)
  const several = useStore(s => s.workspaces.length > 1)
  const shown = [project, ...projects.filter(one => one.id !== project.id && isOpen(one))]
  const leave = (run: () => void) => () => { menu.close(); run() }
  return (
    <>
      <SidebarItem ref={menu.ref} className="fac-switch" icon={<LeganLogo size={16} />} aria-haspopup="menu" aria-expanded={menu.open} aria-label={`Project: ${project.name}`}
        onClick={event => {
          event.stopPropagation()
          menu.toggle()
        }}>{project.name}</SidebarItem>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} width={302} className="fac-projects fac-whole-names" label="Projects" search placeholder="Find a project…"
          header={(
            <div className="fac-projects-of">
              <span><b>{workspace}</b><small>{members === 1 ? '1 member' : `${members} members`}</small></span>
              {several && <Button size="sm" onClick={leave(() => actions.switchWorkspace?.())}>Switch workspace</Button>}
            </div>
          )}
          footer={<Button kind="primary" icon="plus" className="fac-projects-new" onClick={leave(() => actions.newProject?.({ onCreated: id => navigate(modulePath(id)) }))}>New project</Button>}
          items={[{ header: 'Projects' }, ...shown.map(one => ({ id: one.id, label: one.name, radio: true, checked: one.id === project.id, onSelect: () => navigate(modulePath(one.id, module)) }))]} />
      )}
    </>
  )
}
