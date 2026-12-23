import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import type { FactoryPhase } from '../../../../../shared/index.ts'
import { Popover } from '../../../design-system/index.ts'
import { PhaseDates, PhaseName } from './PhaseFields.tsx'
import { usePhases } from './phases.ts'
import './phases.css'

type PhasePopoverProps = { phase: Pick<FactoryPhase, 'id' | 'project'>; anchor: ComponentProps<typeof Popover>['anchor']; onClose: () => void }

export function PhasePopover({ phase: { id, project }, anchor, onClose }: PhasePopoverProps) {
  const phases = usePhases(project)
  const phase = phases.find(one => one.id === id)
  return phase && (
    <Popover anchor={anchor} onClose={onClose} width={320} className="ph-pop" label={`Edit ${phase.name}`}>
      <PhaseForm phase={phase} phases={phases} />
    </Popover>
  )
}

function PhaseForm(props: ComponentProps<typeof PhaseName>) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { box.current?.querySelector('input')?.focus({ preventScroll: true }) }, [])
  return (
    <div ref={box}>
      <PhaseName {...props} />
      <PhaseDates {...props} />
    </div>
  )
}
