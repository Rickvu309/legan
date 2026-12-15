import { LeganLogo } from './LeganLogo.jsx'
import { Inline } from '../../primitives/Stack/Stack.jsx'

export default {
  title: 'Atoms/Brand/Legan logo',
  id: 'components-brand-legan-logo',
  component: LeganLogo,
  args: { size: 40 },
  argTypes: { size: { control: { type: 'range', min: 14, max: 96, step: 2 }, description: 'Width and height in pixels.' }, color: { control: false, description: 'The ink token follows the current theme.' } },
  parameters: { docs: { description: { component: 'The Legan mark uses the ink color in both themes.' } } },
}

export const Playground = {}
export const Mark = { render: () => <Inline gap={4}>{[16, 24, 40, 64].map(size => <LeganLogo key={size} size={size} />)}</Inline> }
