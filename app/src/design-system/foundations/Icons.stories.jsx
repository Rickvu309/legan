import { IconGrid } from '../docs/Specimens.jsx'
import { Icon } from '../icons/Icon.jsx'
import { icons } from '../icons/icons.js'

const Box = ({ title, children }) => <div style={{ width: 880, background: 'var(--raised)', borderRadius: 10, boxShadow: 'inset 0 0 0 .7px var(--rule)', padding: 16, marginBottom: 12 }}>{title && <div style={{ fontSize: 12, color: 'var(--caption)', marginBottom: 12 }}>{title}</div>}{children}</div>

export default {
  title: 'Foundations/Icons',
  component: Icon,
  parameters: { docs: { description: { component: 'Icons traced from the Legan screens. Strokes stay 1px at any size. Click one to copy its name.' } } },
  argTypes: { name: { control: 'select', options: Object.keys(icons) }, size: { control: { type: 'range', min: 10, max: 48, step: 2 } }, color: { control: 'color' } },
}

export const All = { render: () => <Box><IconGrid /></Box> }
export const Playground = { args: { name: 'issues', size: 24 } }
