import { Avatar, Icon, PriorityIcon } from '../../../design-system/index.ts'
import { StageMark } from '../kit/marks.tsx'
import type { StageGroup } from '../kit/stages.ts'
import type { OrderGroup } from './arrange.ts'

const GROUP_STAGE = { 'Needs you': 'needs_input', Working: 'queued', Ready: 'ready', Draft: 'draft', Delivered: 'delivered', Canceled: 'canceled' } as const satisfies Record<StageGroup, string>

export function BoardGlyph({ group: { by, value, id, color } }: { group: OrderGroup }) {
  switch (by) {
    case 'stage': return <StageMark stage={GROUP_STAGE[value as StageGroup]} />
    case 'priority': return <PriorityIcon priority={id} />
    case 'assignee': return value ? <Avatar id={value} size={18} /> : <Icon name="person" />
    case 'label': return color ? <span className="wo-dot" style={{ background: color }} /> : <Icon name="tag" />
    case 'blueprint': return <Icon name="facBlueprints" />
    case 'phase': return <Icon name="calendar" />
    case 'none': return null
  }
}
