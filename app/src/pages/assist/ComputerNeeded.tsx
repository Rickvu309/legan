import { Button } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { computerNeeded } from './sessions.ts'

export function ComputerNeeded({ held, field }: { held: boolean; field: () => HTMLElement | null | undefined }) {
  const needed = useStore(computerNeeded)
  const add = () => {
    field()?.focus()
    actions.addComputer?.()
  }
  return (
    <p className="as-needs-computer" role="status">
      {held && needed && <><span>{needed}</span><Button size="sm" onClick={add}>Add computer</Button></>}
    </p>
  )
}
