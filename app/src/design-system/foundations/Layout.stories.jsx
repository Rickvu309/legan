import { COLORS, ColorGroup, TypeScale, SpacingTable, Radii, Shadows, Easings, IconGrid } from '../docs/Specimens.jsx'

const Box = ({ title, children }) => <div style={{ width: 880, background: 'var(--raised)', borderRadius: 10, boxShadow: 'inset 0 0 0 .7px var(--rule)', padding: 16, marginBottom: 12 }}>{title && <div style={{ fontSize: 12, color: 'var(--caption)', marginBottom: 12 }}>{title}</div>}{children}</div>

export default {
  title: 'Foundations/Layout',
  parameters: { docs: { description: { component: 'Learned from Linear: one shared 8px edge inside the panel, rows on a 44px rhythm.' } } },
}

export const Spacing = { render: () => <Box><SpacingTable /></Box> }
