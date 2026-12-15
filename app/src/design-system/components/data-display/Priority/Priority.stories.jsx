import { PriorityIcon, PRIORITIES, priorityLabel } from './Priority.jsx'

const List = ({ children }) => <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>{children}</div>
const Item = ({ children, label }) => <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>{children}{label}</div>

export default {
  title: 'Atoms/Data display/Priority icon',
  id: 'components-data-display-priority',
  component: PriorityIcon,
  args: { priority: 'high' },
  argTypes: { priority: { control: 'select', options: PRIORITIES.map(p => p.id) } },
  parameters: { docs: { description: { component: 'Priority icons. As tiny controls in a row they hover with a square halo under the icon (class halo sq).' } } },
}

export const Playground = {}
export const Priorities = { render: () => <List>{PRIORITIES.map(p => <Item key={p.id} label={priorityLabel(p.id)}><button className="list-cell list-priority halo sq" aria-label={p.label}><PriorityIcon priority={p.id} /></button></Item>)}</List> }
