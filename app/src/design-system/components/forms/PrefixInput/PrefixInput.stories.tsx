import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { PrefixInput } from './PrefixInput.tsx'
import { Button } from '../../actions/Button/Button.tsx'
import { icons } from '../../../icons/icons.ts'

const meta = {
  title: 'Molecules/Forms/Prefix input',
  id: 'components-forms-prefixinput',
  component: PrefixInput,
  parameters: { docs: { description: { component: 'A text field with fixed text or an icon inside: Linear\'s URL slug field ("office.legan.app/ | kestrelco") and its inline "Filter by name…" search. Controlled with value or uncontrolled with defaultValue; onChange(value, event).' } } },
  args: { prefix: 'office.legan.app/', suffix: '', icon: '', defaultValue: 'kestrelco', placeholder: 'workspace', clearable: false, disabled: false, error: false, bare: false, size: 'md', 'aria-label': 'Workspace URL', onChange: fn(), onClear: fn() },
  argTypes: {
    prefix: { control: 'text', description: 'Fixed text before the value' },
    suffix: { control: 'text', description: 'Fixed text after the value' },
    icon: { control: 'select', options: ['', ...Object.keys(icons)], description: 'Icon at the start' },
    value: { control: false, table: { type: { summary: 'string' } }, description: 'Controlled value.' },
    defaultValue: { control: 'text', description: 'Starting value when uncontrolled' },
    placeholder: { control: 'text' },
    clearable: { control: 'boolean', description: 'Shows a clear button while there is text; Escape also clears' },
    disabled: { control: 'boolean' },
    error: { control: 'text', description: 'true marks the field; a string or element is also shown under it, so a refusal can offer its fix in one click' },
    bare: { control: 'boolean', description: 'No field edge, for filters sitting in a toolbar' },
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'Control size' },
    className: { control: 'text' },
    onChange: { table: { disable: true } },
    onClear: { table: { disable: true } },
  },
  decorators: [Story => <div style={{ width: 'min(280px, 100%)' }}><Story /></div>],
} satisfies Meta<typeof PrefixInput>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const UrlSlug: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByText('office.legan.app/')).toBeVisible()
    const field = c.getByRole('textbox', { name: 'Workspace URL' })
    await userEvent.type(field, '-team')
    await expect(field).toHaveValue('kestrelco-team')
    await expect(args.onChange).toHaveBeenLastCalledWith('kestrelco-team', expect.anything())
  },
}

export const SearchFilter: Story = {
  args: { prefix: '', icon: 'search', defaultValue: '', placeholder: 'Filter by name…', clearable: true, bare: true, 'aria-label': 'Filter by name' },
  render: function Render(args) {
    const [q, setQ] = useState('')
    const labels = ['AI Quality', 'Type', 'Bug', 'Feature'].filter(l => l.toLowerCase().includes(q.toLowerCase()))
    return (
      <>
        <PrefixInput {...args} value={q} onChange={(v, e) => { setQ(v); args.onChange!(v, e) }} />
        <ul style={{ margin: '8px 0 0', padding: '0 4px', listStyle: 'none', fontSize: 13, color: 'var(--body)', lineHeight: '24px' }}>
          {labels.map(l => <li key={l}>{l}</li>)}
        </ul>
      </>
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const field = c.getByRole('textbox', { name: 'Filter by name' })
    await expect(c.queryByRole('button', { name: 'Clear' })).toBeNull()
    await userEvent.type(field, 'ty')
    await expect(c.getByText('Type')).toBeVisible()
    await expect(c.queryByText('Bug')).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Clear' }))
    await expect(field).toHaveValue('')
    await expect(field).toHaveFocus()
    await expect(args.onClear).toHaveBeenCalledTimes(1)
    await expect(c.getByText('Bug')).toBeVisible()
  },
}

export const ErrorState: Story = {
  args: { defaultValue: 'kestrel co', error: 'Use only letters, numbers and dashes' },
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Workspace URL' })
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveAccessibleDescription('Use only letters, numbers and dashes')
  },
}

export const ErrorWithSuggestion: Story = {
  render: function Render(args) {
    const [slug, setSlug] = useState('acme')
    const taken = slug === 'acme'
    const refusal = <>office.legan.app/acme is taken. Try office.legan.app/acme2. <Button kind="ghost" size="sm" onClick={() => setSlug('acme2')}>Use acme2</Button></>
    return <PrefixInput {...args} value={slug} onChange={(v, e) => { setSlug(v); args.onChange!(v, e) }} error={taken ? refusal : undefined} />
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = c.getByRole('textbox', { name: 'Workspace URL' })
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveAccessibleDescription('office.legan.app/acme is taken. Try office.legan.app/acme2. Use acme2')
    await userEvent.click(c.getByRole('button', { name: 'Use acme2' }))
    await expect(field).toHaveValue('acme2')
    await expect(c.queryByRole('alert')).toBeNull()
  },
}

export const Disabled: Story = { args: { disabled: true } }
