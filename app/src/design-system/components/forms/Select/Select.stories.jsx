import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, screen, userEvent, within } from 'storybook/test'
import { Select } from './Select.jsx'

const ENVIRONMENTS = [
  { value: 'none', label: 'No environment', icon: 'connection' },
  { value: 'staging', label: 'Staging', icon: 'shield', description: 'eu-west' },
  { value: 'production', label: 'Production', icon: 'shield', description: 'us-east' },
]

const MODELS = [
  { value: 'opus', label: 'Opus 5.5', icon: 'sparkle', shortcut: '1' },
  { value: 'sonnet', label: 'Sonnet 5.5', icon: 'sparkle', shortcut: '2' },
  { value: 'haiku', label: 'Haiku 5.5', icon: 'sparkle', shortcut: '3' },
  { value: 'fable', label: 'Fable 5.2', icon: 'sparkle', shortcut: '4' },
]

const ASSIGNEES = ['Alex Chen', 'Bea Novak', 'Chidi Okafor', 'Dana Reyes', 'Eli Brandt', 'Farah Haddad', 'Gus Lindqvist']
  .map(name => ({ value: name.toLowerCase().replace(' ', '-'), label: name, icon: 'user' }))

export default {
  title: 'Molecules/Forms/Select',
  id: 'components-forms-select',
  component: Select,
  args: {
    value: 'none', options: ENVIRONMENTS, placeholder: 'Select…', size: 'md', variant: 'secondary',
    search: false, disabled: false, ariaLabel: 'Environment', onChange: fn(),
  },
  argTypes: {
    value: { control: 'text', description: 'The chosen option value.' },
    onChange: { description: 'Called with (value, option) when a different option is picked.' },
    options: { control: false, description: 'Strings or objects with value, label and optional icon, iconNode, description, shortcut or disabled.' },
    placeholder: { description: 'Shown when no option matches value.' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'Control size: sm 24, md 28, lg 32.' },
    variant: { control: 'inline-radio', options: ['secondary', 'ghost', 'field'], description: 'Pill, plain trigger or bordered form field.' },
    search: { description: 'Adds a type-to-filter field to the Menu.' },
    searchPlaceholder: { control: 'text', description: 'Placeholder of the search field.' },
    disabled: { control: 'boolean' },
    width: { control: 'number', description: 'Menu width in px (220 by default).' },
    ariaLabel: { control: 'text', description: 'Names the picker for assistive tech.' },
    className: { table: { disable: true } },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    return <Select {...args} onChange={(v, o) => { updateArgs({ value: v }); args.onChange(v, o) }} />
  },
  parameters: { layout: 'padded', docs: { description: { component: 'A pill that opens a Menu anchored 4px below it. The chosen option is checked; the trigger keeps its hover look while open.' } } },
  decorators: [Story => <div style={{ minHeight: 280 }}><Story /></div>],
}

export const Playground = {}

export const Field = {
  args: { variant: 'field', value: 'System', options: ['System', 'Light', 'Dark'], ariaLabel: 'Interface theme' },
}

export const Searchable = {
  args: { value: 'bea-novak', options: ASSIGNEES, search: true, searchPlaceholder: 'Assign to…', ariaLabel: 'Assignee' },
}

export const GhostVariant = {
  args: { value: 'opus', options: MODELS, variant: 'ghost', size: 'sm', ariaLabel: 'Model' },
}

export const Placeholder = { args: { value: undefined, placeholder: 'Choose…' } }

export const Disabled = { args: { value: 'staging', disabled: true } }

export const Interactive = {
  args: { value: 'opus', options: MODELS, ariaLabel: 'Model' },
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: /^Model:/ })
    await expect(trigger).toHaveTextContent('Opus 5.5')
    await userEvent.click(trigger)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Haiku 5\.5/ }))
    await expect(args.onChange).toHaveBeenCalledWith('haiku', expect.objectContaining({ label: 'Haiku 5.5' }))
    await waitFor(() => expect(trigger).toHaveTextContent('Haiku 5.5'))
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  },
}
