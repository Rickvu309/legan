import { COLORS, ColorGroup, TypeScale, SpacingTable, Radii, Shadows, Easings, IconGrid } from '../docs/Specimens.jsx'

const Box = ({ title, children }) => <div style={{ width: 880, background: 'var(--raised)', borderRadius: 10, boxShadow: 'inset 0 0 0 .7px var(--rule)', padding: 16, marginBottom: 12 }}>{title && <div style={{ fontSize: 12, color: 'var(--caption)', marginBottom: 12 }}>{title}</div>}{children}</div>

export default {
  title: 'Foundations/Typography',
  parameters: { docs: { description: { component: 'Inter 400, 500 and 600. Sentence case, short copy.' } } },
}

export const Scale = { render: () => <Box><TypeScale /></Box> }
