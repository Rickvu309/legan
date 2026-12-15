import { COLORS, ColorGroup, TypeScale, SpacingTable, Radii, Shadows, Easings, IconGrid } from '../docs/Specimens.jsx'

const Box = ({ title, children }) => <div style={{ width: 880, background: 'var(--raised)', borderRadius: 10, boxShadow: 'inset 0 0 0 .7px var(--rule)', padding: 16, marginBottom: 12 }}>{title && <div style={{ fontSize: 12, color: 'var(--caption)', marginBottom: 12 }}>{title}</div>}{children}</div>

export default {
  title: 'Foundations/Color',
  parameters: { docs: { description: { component: 'Neutral grays carry the product; jade marks action and selection only. Click a swatch to copy its token.' } } },
}

export const Palette = { render: () => <>{COLORS.map(([group, tokens]) => <Box key={group} title={group}><ColorGroup tokens={tokens} /></Box>)}</> }
