import { Button, IconButton, registerIcons } from '../../../design-system/index.ts'
import { nextZoom } from './roadmapScale.ts'

registerIcons({ woMinus: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M4 8h8"/></svg>' })

type ControlProps = { zoom: number; onZoom: (zoom: number) => void; onStep: (by: 1 | -1) => void; onToday: () => void; onAddPhase: () => void }

export function RoadmapControls({ zoom, onZoom, onStep, onToday, onAddPhase }: ControlProps) {
  const less = nextZoom(zoom, -1), more = nextZoom(zoom, 1)
  return (
    <div className="wor-controls" role="group" aria-label="Timeline">
      <IconButton size="sm" icon="woMinus" label="Zoom out" disabledReason={less === zoom ? 'This is the smallest size.' : undefined} onClick={() => onZoom(less)} />
      <Button size="sm" kind="ghost" className="wor-percent" aria-label={`Zoom ${Math.round(zoom * 100)}%. Set to 100%`} onClick={() => onZoom(1)}>{Math.round(zoom * 100)}%</Button>
      <IconButton size="sm" icon="plus" label="Zoom in" disabledReason={more === zoom ? 'This is the largest size.' : undefined} onClick={() => onZoom(more)} />
      <span className="wor-gap" />
      <IconButton size="sm" icon="arrowLeft" label="Earlier" onClick={() => onStep(-1)} />
      <Button size="sm" kind="ghost" onClick={onToday}>Today</Button>
      <IconButton size="sm" icon="arrowRight" label="Later" onClick={() => onStep(1)} />
      <span className="wor-gap" />
      <Button size="sm" kind="ghost" icon="plus" aria-label="Add phase" onClick={onAddPhase}>Phase</Button>
    </div>
  )
}
