import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { Kbd, Keys } from './Kbd.tsx'
import { Inline } from '../../primitives/Stack/Stack.tsx'
import { EmptyChord } from '../../feedback/EmptyState/EmptyState.tsx'

const meta = {
  title: 'Atoms/Data display/Shortcut',
  id: 'components-data-display-shortcut',
  component: Kbd,
  args: { children: 'K', kind: 'outlined' },
  parameters: { docs: { description: { component: 'Label a keyboard shortcut. Use one Kbd per key and keep the shortcut next to its action.' } } },
  argTypes: {
    kind: { control: 'inline-radio', options: ['outlined', 'plain', 'on-accent'], mapping: { outlined: '' }, description: 'Match the keycap to the surrounding control.' },
    children: { control: 'text', description: 'A single key name or modifier symbol.' },
  },
} satisfies Meta<typeof Kbd>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  render: args => args.kind === 'on-accent'
    ? <span style={{ display: 'inline-flex', padding: 'var(--space-2)', background: 'var(--accent)', color: 'var(--on-accent)', borderRadius: 'var(--r-md)' }}><Kbd {...args} /></span>
    : <Kbd {...args} />,
}
export const Shortcuts: Story = {
  render: () => <Inline gap={5} wrap>
    <Inline gap={1}><Kbd>⌘</Kbd><Kbd>K</Kbd></Inline>
    <Inline gap={1}><Kbd>G</Kbd><Kbd>I</Kbd></Inline>
    <Kbd kind="plain">Esc</Kbd>
  </Inline>,
}
export const Sequence: Story = {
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

function onPlatform(platform: string) {
  return () => {
    const own = Object.getOwnPropertyDescriptor(navigator, 'platform')
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => platform })
    return () => (own ? Object.defineProperty(navigator, 'platform', own) : delete (navigator as { platform?: string }).platform)
  }
}
const ModKeys = () => <Inline gap={5} wrap><Keys keys="Mod F" /><Keys keys="Mod ⇧ K" kind="plain" /><Kbd>Mod</Kbd></Inline>

export const ModOnMac: Story = {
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
export const ModElsewhere: Story = {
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

const Spellings = () => <Inline gap={5} wrap><Keys keys="Alt F" /><Keys keys="⌥ F" /><Keys keys="Option F" kind="plain" /><Keys keys="Shift K" /><Keys keys="Ctrl K" /></Inline>

export const ModifiersOnMac: Story = {
  name: 'Modifiers on a Mac',
  beforeEach: onPlatform('MacIntel'),
  render: Spellings,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getAllByText('⌥')).toHaveLength(3)
    await expect(c.getAllByText('⇧')).toHaveLength(1)
    await expect(c.getAllByText('⌃')).toHaveLength(1)
    for (const name of ['Alt', 'Option', 'Shift', 'Ctrl']) await expect(c.queryByText(name)).not.toBeInTheDocument()
  },
}

export const ModifiersElsewhere: Story = {
  name: 'Modifiers on Windows and Linux',
  beforeEach: onPlatform('Win32'),
  render: Spellings,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getAllByText('Alt')).toHaveLength(3)
    await expect(c.getAllByText('Shift')).toHaveLength(1)
    await expect(c.getAllByText('Ctrl')).toHaveLength(1)
    for (const glyph of ['⌥', '⇧', '⌃', 'Option']) await expect(c.queryByText(glyph)).not.toBeInTheDocument()
  },
}

const separators = (canvasElement: HTMLElement) => within(canvasElement).getAllByText('then').map(then => then.className)

export const OneSeparator: Story = {
  name: 'One separator',
  render: () => (
    <Inline gap={5} wrap>
      <Keys keys="N then D" />
      <span style={{ display: 'inline-flex', padding: 'var(--space-2)', background: 'var(--accent)', color: 'var(--on-accent)', borderRadius: 'var(--r-md)' }}>
        <EmptyChord keys={['N', 'D']} />
      </span>
    </Inline>
  ),
  play: async ({ canvasElement }) => {
    await expect(separators(canvasElement)).toEqual(['keys-then', 'keys-then'])
  },
}
