import { Button, Icon, IconButton, Menu, usePopover } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import type { FactoryModule } from './modules.ts'
import { spoken, TASK_APP, type ModuleId } from './paths.ts'

type ModuleMenuProps = { modules: readonly FactoryModule[]; current: FactoryModule; onOpen: (id: ModuleId) => void; onBack: () => void }

const SEARCH_FROM = 10

export function ModuleMenu({ modules, current, onOpen, onBack }: ModuleMenuProps) {
  const menu = usePopover<HTMLButtonElement>()
  const rows = (group: FactoryModule['group']) => modules.filter(one => one.group === group).map(({ id, label, icon, key }) => ({
    id, label, icon, shortcut: spoken(key), onSelect: () => onOpen(id),
  }))
  return (
    <div className="fac-back">
      <IconButton icon="back" label={`${current.label}, back to the main menu`} tooltip="Main menu" onClick={onBack} />
      <Button ref={menu.ref} kind="ghost" className="fac-module-name" aria-haspopup="menu" aria-expanded={menu.open} aria-label={`${current.label}, switch module`} onClick={menu.toggle}>
        {current.label}<Icon name="chevronDown" size={12} />
      </Button>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="center" width={256} label="Switch module" search={modules.length >= SEARCH_FROM} placeholder="Find a module…"
          items={[...rows('start'), { separator: true }, ...rows('work'), { separator: true }, ...rows('setup'), { id: 'tasks', label: 'Task app', icon: 'openOut', onSelect: () => navigate(TASK_APP) }]} />
      )}
    </div>
  )
}
