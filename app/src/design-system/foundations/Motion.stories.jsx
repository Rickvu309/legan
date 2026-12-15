import { Specimen, Easings, DurationTokens } from '../docs/Specimens.jsx'

export default {
  parameters: { layout: 'padded', docs: { description: { component: 'Choose a track to play the curve at a common speed. Select a duration to copy its CSS variable.' } } },
  title: 'Foundations/Motion',
}

export const Easing = { render: () => <Specimen title="Easing curves"><Easings /></Specimen> }
export const Durations = { render: () => <Specimen title="Duration tokens"><DurationTokens /></Specimen> }
