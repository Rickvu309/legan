import { Specimen, Radii, Shadows } from '../docs/Specimens.jsx'

export default {
  parameters: { layout: 'padded', docs: { description: { component: 'Choose a shape or shadow to copy its CSS variable.' } } },
  title: 'Foundations/Radius and elevation',
}

export const Radius = { render: () => <Specimen><Radii /></Specimen> }
export const Elevation = { render: () => <Specimen><Shadows /></Specimen> }
