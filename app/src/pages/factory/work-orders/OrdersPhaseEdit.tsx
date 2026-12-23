import type { FactoryPhase } from '../../../../../shared/index.ts'
import { IconButton, usePopover } from '../../../design-system/index.ts'
import { PhasePopover } from '../phases/PhasePopover.tsx'

export function OrdersPhaseEdit({ phase }: { phase: FactoryPhase }) {
  const { open, ref, anchor, toggle, close } = usePopover<HTMLButtonElement>()
  return (
    <span className="ot-phase">
      <IconButton ref={ref} size="sm" tone="inherit" icon="pencil" label={`Edit ${phase.name}`} tooltip="Edit phase" aria-haspopup="dialog" aria-expanded={open} onClick={toggle} />
      {open && <PhasePopover phase={phase} anchor={anchor} onClose={close} />}
    </span>
  )
}
