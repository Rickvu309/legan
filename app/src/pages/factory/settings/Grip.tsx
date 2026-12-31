import { IconButton } from '../../../design-system/index.ts'
import type { Move } from '../../../lib/reorder/useReorder.ts'

export function Grip({ name, move }: { name: string; move: Move }) {
  return <span className="fac-set-handle"><IconButton icon="facGrip" size="sm" className="fac-set-grip" label={`Reorder ${name}`} tooltip="Drag to reorder" keys="Alt ↑↓" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onPointerDown={move.grab} /></span>
}
