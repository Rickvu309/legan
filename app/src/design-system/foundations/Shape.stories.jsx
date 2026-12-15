import { COLORS, ColorGroup, TypeScale, SpacingTable, Radii, Shadows, Easings, IconGrid } from '../docs/Specimens.jsx'

const Box = ({ title, children }) => <div style={{ width: 880, background: 'var(--raised)', borderRadius: 10, boxShadow: 'inset 0 0 0 .7px var(--rule)', padding: 16, marginBottom: 12 }}>{title && <div style={{ fontSize: 12, color: 'var(--caption)', marginBottom: 12 }}>{title}</div>}{children}</div>

export default { title: 'Foundations/Radius and elevation' }

export const Radius = { render: () => <Box><Radii /></Box> }
export const Elevation = { render: () => <Box><Shadows /></Box> }
