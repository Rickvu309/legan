import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ColorField, ColorSwatches } from './ColorField.tsx'
import { Field } from '../Field/Field.tsx'
import { Chip } from '../../data-display/Chip/Chip.tsx'
import { AVATAR_COLORS, LABEL_COLORS, isHexColor } from '../../../tokens/palette.ts'

const meta = {
  title: 'Molecules/Forms/Color field',
  component: ColorField,
  args: { value: LABEL_COLORS[0], colors: LABEL_COLORS, disabled: false, onChange: fn() },
  argTypes: {
    value: { control: 'text', description: 'The current draft, including a partially typed hex value.' },
    colors: { control: 'object', description: 'Ordered list of six-digit hex values.' },
    onChange: { description: 'Receives the new value from a swatch, the color picker or the text field.' },
    preview: { control: false, description: 'Optional example showing how the color will be used.' },
    disabled: { control: 'boolean' },
  },
  parameters: { docs: { description: { component: 'Choose a preset or enter a custom color for a label. Use ColorSwatches alone for a restricted palette. These colors are stored with records and stay the same across themes.' } } },
  decorators: [Story => <div style={{ width: 'min(400px, 82vw)' }}><Story /></div>],
  render: function Example(args) {
    const [, update] = useArgs()
    const valid = isHexColor(args.value)
    return (
      <Field label="Color" error={valid ? null : 'Enter a six-digit hex color.'}>
        <ColorField {...args} onChange={value => { update({ value }); args.onChange!(value) }}
          preview={<Chip dot={valid ? args.value : 'var(--caption)'}>Email</Chip>} />
      </Field>
    )
  },
} satisfies Meta<typeof ColorField>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Invalid: Story = { args: { value: '#abc' } }
export const Disabled: Story = { args: { disabled: true } }
export const Presets: Story = {
  args: { value: AVATAR_COLORS[0], colors: AVATAR_COLORS },
  render: function Example(args) {
    const [, update] = useArgs()
    return <ColorSwatches {...args} label="Avatar color" onChange={value => { update({ value }); args.onChange!(value) }} />
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const first = c.getByRole('radio', { name: 'Slate' })
    const last = c.getByRole('radio', { name: 'Gray' })
    await expect(first).toBeChecked()
    await userEvent.tab()
    await expect(first).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(last).toBeChecked())
    await expect(last).toHaveFocus()
    await expect(args.onChange).toHaveBeenCalledWith(AVATAR_COLORS.at(-1))
    await userEvent.keyboard('{Home}')
    await waitFor(() => expect(first).toBeChecked())
    await expect(first).toHaveFocus()
  },
}
