import { expect, within } from 'storybook/test'
import { Kbd, Keys } from './Kbd.jsx'
import { Inline } from '../../primitives/Stack/Stack.jsx'

export default {
  title: 'Atoms/Data display/Shortcut',
  id: 'components-data-display-shortcut',
  component: Kbd,
  args: { children: 'K', kind: 'outlined' },
  parameters: { docs: { description: { component: 'Label a keyboard shortcut. Use one Kbd per key and keep the shortcut next to its action.' } } },
  argTypes: {
    kind: { control: 'inline-radio', options: ['outlined', 'plain', 'on-accent'], mapping: { outlined: '' }, description: 'Match the keycap to the surrounding control.' },
    children: { control: 'text', description: 'A single key name or modifier symbol.' },
  },
}

export const Playground = {
  render: args => args.kind === 'on-accent'
    ? <span style={{ display: 'inline-flex', padding: 'var(--space-2)', background: 'var(--accent)', color: 'var(--on-accent)', borderRadius: 'var(--r-md)' }}><Kbd {...args} /></span>
    : <Kbd {...args} />,
}
export const Shortcuts = {
  render: () => <Inline gap={5} wrap>
    <Inline gap={1}><Kbd>⌘</Kbd><Kbd>K</Kbd></Inline>
    <Inline gap={1}><Kbd>G</Kbd><Kbd>I</Kbd></Inline>
    <Kbd kind="plain">Esc</Kbd>
  </Inline>,
}
export const Sequence = {
  render: () => <Inline gap={5} wrap>
    <Keys keys="G then I" />
    <Keys keys="O W" />
    <Keys keys="⌘ K" />
    <Keys keys="⌥ ⇧ Q" kind="plain" />
  </Inline>,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getAllByText('then')).toHaveLength(2)
  },
}

function onPlatform(platform) {
  return () => {
    const own = Object.getOwnPropertyDescriptor(navigator, 'platform')
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => platform })
    return () => (own ? Object.defineProperty(navigator, 'platform', own) : delete navigator.platform)
  }
}
const ModKeys = () => <Inline gap={5} wrap><Keys keys="Mod F" /><Keys keys="Mod ⇧ K" kind="plain" /><Kbd>Mod</Kbd></Inline>

export const ModOnMac = {
  name: 'Mod on a Mac',
  beforeEach: onPlatform('MacIntel'),
  render: ModKeys,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getAllByText('⌘')).toHaveLength(3)
    await expect(c.queryByText('Mod')).not.toBeInTheDocument()
    await expect(c.queryByText('then')).not.toBeInTheDocument()
  },
}
export const ModElsewhere = {
  name: 'Mod on Windows and Linux',
  beforeEach: onPlatform('Win32'),
  render: ModKeys,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getAllByText('Ctrl')).toHaveLength(3)
    await expect(c.queryByText('Mod')).not.toBeInTheDocument()
    await expect(c.queryByText('then')).not.toBeInTheDocument()
  },
}
