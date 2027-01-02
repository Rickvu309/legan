import { Button, Icon, IconButton, Menu, usePopover } from '../../../design-system/index.ts'
import { officeOpen } from '../../../lib/available.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import type { FactoryModule } from './modules.ts'
import { spoken, TASK_APP, TASK_NAME, type ModuleId } from './paths.ts'

type ModuleMenuProps = { modules: readonly FactoryModule[]; current: FactoryModule; running: number; waiting: number; onNeeds: () => void; onOpen: (id: ModuleId) => void; onBack: () => void }

const SEARCH_FROM = 10

export function ModuleMenu({ modules, current, running, waiting, onNeeds, onOpen, onBack }: ModuleMenuProps) {
  const menu = usePopover<HTMLButtonElement>()
  const office = useStore(officeOpen)
  const rows = (group: FactoryModule['group']) => modules.filter(one => one.group === group).map(({ id, label, icon, key }) => ({
    id, label, icon, shortcut: spoken(key), onSelect: () => onOpen(id),
    ...(id === 'agents' && running > 0 && { trail: <span>{running}<span className="sr-only"> running</span></span> }),
  }))
  const work = rows('work')
  return (
    <div className="fac-back" data-escape-passes>
      <IconButton icon="back" label={`${current.label}, back to the main menu`} tooltip="Main menu" keys="Esc" onClick={onBack} />
      <Button ref={menu.ref} kind="ghost" className="fac-module-name" aria-haspopup="menu" aria-expanded={menu.open} aria-label={`${current.label}, switch module`} onClick={menu.toggle}>
        {current.label}<Icon name="chevronDown" size={12} />
      </Button>
      {menu.open && (
        <Menu anchor={menu.anchor} onClose={menu.close} align="center" width={256} label="Switch module" search={modules.length >= SEARCH_FROM} placeholder="Find a module…"
          items={[...rows('top'), { id: 'needs', label: 'Needs you', icon: 'alert', shortcut: spoken('g n'), onSelect: onNeeds, ...(waiting > 0 && { trail: <span className="fac-badge">{waiting}<span className="sr-only"> {waiting === 1 ? 'thing' : 'things'}</span></span> }) }, ...rows('start'), ...(work.length ? [{ separator: true as const }, ...work] : []), { separator: true }, ...rows('setup'), ...(office ? [{ id: 'tasks', label: TASK_NAME, icon: 'openOut', onSelect: () => navigate(TASK_APP) }] : [])]} />
      )}
    </div>
  )
}
