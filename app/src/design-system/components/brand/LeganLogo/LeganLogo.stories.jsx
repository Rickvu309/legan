import { LeganLogo } from './LeganLogo.jsx'

export default {
  title: 'Components/Brand/Legan logo',
  component: LeganLogo,
  args: { size: 40, color: '#0D1016' },
  argTypes: { size: { control: { type: 'range', min: 14, max: 96, step: 2 } }, color: { control: 'color' } },
  parameters: { docs: { description: { component: 'The Legan mark. Use ink on light surfaces; never recolor it to the accent.' } } },
}

export const Playground = {}
export const Mark = {}
