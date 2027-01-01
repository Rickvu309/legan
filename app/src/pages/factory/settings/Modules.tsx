import { useState } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { confirmDialog, Icon, SettingsCard, toast, Toggle, useFlip } from '../../../design-system/index.ts'
import { getState, patch, useStore } from '../../../lib/store.ts'
import { moduleOrder } from '../frame/moduleOrder.ts'
import { MODULES, type FactoryModule } from '../frame/modules.ts'
import { offered, onlyOwnerSees, useOffered } from '../frame/offered.ts'
import { needsYou, waitingIn } from '../home/home.ts'
import { useFacts } from '../home/useFacts.ts'
import { moved } from './phases.ts'
import { SettingsFrame } from './SettingsFrame.tsx'
import { useReorder } from '../../../lib/reorder/useReorder.ts'
import { Grip } from './Grip.tsx'

export function Modules({ project }: { project: Project }) {
  const { movable, off } = moduleOrder(useOffered(MODULES), project.factoryModules)
  const only = useStore(s => onlyOwnerSees('feedback', s, off))
  const waiting = waitingIn(needsYou(useFacts(project.id)))
  const [said, setSaid] = useState('')
  const { list, drag, move } = useReorder(movable.length, place)
  const preview = drag ? moved(movable, drag.id, drag.to) : []
  const shown = preview.length ? preview : movable
  useFlip(list, [shown.map(one => one.id).join()], { skipOnKey: true })

  function change(order?: FactoryModule[], toggle?: { id: string; show: boolean }) {
    const current = () => getState().projects.find(one => one.id === project.id)?.factoryModules
    const before = current() ?? null
    const { movable, off, save } = moduleOrder(offered(MODULES, getState()), before)
    if (toggle?.show) off.delete(toggle.id)
    else if (toggle) off.add(toggle.id)
    const factoryModules = save((order ?? movable).map(one => one.id), [...off])
    patch('projects', project.id, { factoryModules })
    const replaceKey = `modules-${project.id}`
    toast('Modules updated', { action: 'Undo', replaceKey, onAction: () => {
      if (JSON.stringify(current()) === JSON.stringify(factoryModules)) patch('projects', project.id, { factoryModules: before })
      else toast('This setting changed again, so it stays as it is.', { replaceKey })
    } })
  }

  function place(id: string, to: number) {
    const next = moved(movable, id, to)
    if (!next.length) return
    const held = document.activeElement
    change(next)
    const at = next.findIndex(one => one.id === id)
    setSaid(`${next[at]!.label} is now ${at + 1} of ${next.length}.`)
    requestAnimationFrame(() => { if (held instanceof HTMLElement && held.isConnected && document.activeElement === document.body) held.focus() })
  }

  async function toggle({ id, label }: FactoryModule, show: boolean) {
    const n = waiting[id]
    if (!show && n && !await confirmDialog({
      title: `Hide ${label}?`, confirm: 'Hide',
      body: `${n} ${n === 1 ? 'thing needs' : 'things need'} you in ${label}. ${n === 1 ? 'It stays' : 'They stay'} on Home and in Needs you.`,
    })) return
    change(undefined, { id, show })
  }

  return (
    <SettingsFrame project={project} title="Modules" description={`The order and what is hidden are the same for everyone on this project. Home, Needs you and Settings always stay.${only ? ' Only the workspace owner sees Feedback.' : ''}`}>
      <SettingsCard flush>
        <p className="sr-only" role="status">{said}</p>
        <ul className="fac-set-phases" ref={list} data-moving={!!drag || undefined}>
          {shown.map((item, n) => {
            const control = move(item.id, n)
            return (
              <li key={item.id} className="fac-set-phase fac-set-module" data-flip-key={item.id} data-id={item.id} data-dragging={control.dragging || undefined} onKeyDown={control.keys}>
                <Grip name={item.label} move={control} />
                <Icon name={item.icon} />
                <span>{item.label}</span>
                <Toggle label={`Show ${item.label}`} checked={!off.has(item.id)} onChange={show => void toggle(item, show)} />
              </li>
            )
          })}
        </ul>
      </SettingsCard>
    </SettingsFrame>
  )
}
