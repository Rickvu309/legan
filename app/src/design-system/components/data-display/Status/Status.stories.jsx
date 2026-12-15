import { StatusIcon, STATUSES, statusLabel } from './Status.jsx'

const List = ({ children }) => <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>{children}</div>
const Item = ({ children, label }) => <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>{children}{label}</div>

export default {
  title: 'Atoms/Data display/Status icon',
  id: 'components-data-display-status',
  component: StatusIcon,
  args: { status: 'in-review' },
  argTypes: { status: { control: 'select', options: STATUSES.map(s => s.id) } },
  parameters: { docs: { description: { component: 'Status icons. As tiny controls in a row they hover with a round halo under the icon (class halo).' } } },
}

export const Playground = {}
export const Statuses = { render: () => <List>{STATUSES.map(s => <Item key={s.id} label={statusLabel(s.id)}><button className="list-cell list-status halo" aria-label={s.label}><StatusIcon status={s.id} /></button></Item>)}</List> }
