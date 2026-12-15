import { COLORS, ColorGroup, TypeScale, SpacingTable, Radii, Shadows, Easings, DurationTokens, IconGrid } from '../docs/Specimens.jsx'

const Box = ({ title, children }) => <div style={{ width: 880, background: 'var(--raised)', borderRadius: 10, boxShadow: 'inset 0 0 0 .7px var(--rule)', padding: 16, marginBottom: 12 }}>{title && <div style={{ fontSize: 12, color: 'var(--caption)', marginBottom: 12 }}>{title}</div>}{children}</div>

export default {
  title: 'Foundations/Motion',
  parameters: { docs: { description: { component: 'Linear\'s easing curves and duration tokens, staying under 320ms. Keyboard actions never animate; exits are shorter than entrances. Click a track to play it.' } } },
}

export const Easing = { render: () => <Box title="Easing curves"><Easings /></Box> }
export const Durations = { render: () => <Box title="Duration tokens"><DurationTokens /></Box> }
