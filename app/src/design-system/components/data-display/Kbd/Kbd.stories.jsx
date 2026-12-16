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
// Tooltips, menus, the command menu and the shortcut sheet pass a shortcut string to Keys.
// A sequence reads like Linear: 'G I' or 'G then I' shows "G then I"; modifiers join the key that follows.
export const Sequence = {
  render: () => <Inline gap={5} wrap>
    <Keys keys="G then I" />
    <Keys keys="O W" />
    <Keys keys="⌘ K" />
    <Keys keys="⌥ ⇧ Q" kind="plain" />
  </Inline>,
  play: async ({ canvasElement }) => {
    // Two sequences get "then"; the ⌘ K and ⌥ ⇧ Q chords don't.
    await expect(within(canvasElement).getAllByText('then')).toHaveLength(2)
  },
}
