import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { Composer } from './Composer.jsx'
import { Select } from '../Select/Select.jsx'
import { IconButton } from '../../actions/IconButton/IconButton.jsx'

const MODES = [
  { id: 'chat', label: 'Chat', icon: 'compose' },
  { id: 'code', label: 'Code', icon: 'agent' },
]

const ENVIRONMENTS = [
  { value: 'none', label: 'No environment', icon: 'connection' },
  { value: 'staging', label: 'Staging', icon: 'shield' },
  { value: 'production', label: 'Production', icon: 'shield' },
]

const MODELS = [
  { value: 'opus', label: 'Opus 5.5', icon: 'sparkle' },
  { value: 'sonnet', label: 'Sonnet 5.5', icon: 'sparkle' },
  { value: 'haiku', label: 'Haiku 5.5', icon: 'sparkle' },
]

function WorkFooter() {
  const [env, setEnv] = useState('none')
  const [model, setModel] = useState('opus')
  return (
    <>
      <Select variant="ghost" size="sm" ariaLabel="Environment" value={env} onChange={setEnv} options={ENVIRONMENTS} />
      <Select variant="ghost" size="sm" ariaLabel="Model" value={model} onChange={setModel} options={MODELS} />
    </>
  )
}

export default {
  title: 'Organisms/Forms/Composer',
  id: 'components-forms-composer',
  component: Composer,
  args: {
    variant: 'prompt', defaultValue: '', placeholder: 'What would you like to build?', submitLabel: 'Send',
    disabled: false, submitting: false, onChange: fn(), onSubmit: fn(), onModeChange: fn(),
  },
  argTypes: {
    variant: { control: 'inline-radio', options: ['prompt', 'comment'], description: 'prompt: roomy, with mode pills above. comment: compact box under an issue.' },
    value: { control: 'text', description: 'Controlled text. Leave unset to let the Composer keep its own (cleared after submit).' },
    defaultValue: { control: 'text', description: 'Starting text when uncontrolled.' },
    onChange: { description: 'Called with the new text on every keystroke.' },
    onSubmit: { description: 'Called with (text, { mode }) on the send button or ⌘↵ / Ctrl+↵.' },
    placeholder: { control: 'text' },
    modes: { control: false, description: '[{ id, label, icon }] shown as pills above the card.' },
    mode: { control: 'text', description: 'Controlled mode id; defaults to the first mode.' },
    onModeChange: { description: 'Called with the picked mode id.' },
    footerLeft: { control: false, description: 'Controls at the bottom left, such as environment and model pickers.' },
    footerRight: { control: false, description: 'Controls before the send button, such as attach.' },
    submitLabel: { control: 'text', description: 'Accessible name and tooltip of the send button.' },
    disabled: { control: 'boolean' },
    submitting: { control: 'boolean', description: 'Shows the send button busy and blocks another submit.' },
    rows: { control: { type: 'number', min: 1, max: 12 }, description: 'Minimum height in lines (prompt 2, comment 1). Grows to 12 lines.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded', docs: { description: { component: 'A raised card with a growing text area and a round send button. Send stays off while the text is empty or a submit is running. ⌘↵ or Ctrl+↵ submits.' } } },
  decorators: [Story => <div style={{ maxWidth: 700, margin: '40px auto' }}><Story /></div>],
}

export const Playground = {}

export const PromptWork = {
  args: { modes: MODES },
  render: function Render(args) {
    const [text, setText] = useState('')
    const [mode, setMode] = useState('code')
    return (
      <Composer {...args} value={text} mode={mode}
        onChange={v => { setText(v); args.onChange(v) }}
        onModeChange={m => { setMode(m); args.onModeChange(m) }}
        onSubmit={(v, meta) => { args.onSubmit(v, meta); setText('') }}
        footerLeft={<WorkFooter />}
        footerRight={<IconButton icon="plus" label="Add context" size="md" />} />
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const input = c.getByRole('textbox', { name: 'What would you like to build?' })
    const send = c.getByRole('button', { name: 'Send' })
    await expect(send).toBeDisabled()
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    await expect(args.onModeChange).toHaveBeenCalledWith('chat')
    await expect(c.getByRole('radio', { name: 'Chat' })).toHaveAttribute('aria-checked', 'true')
    await expect(c.getByRole('radio', { name: 'Code' })).toHaveAttribute('aria-checked', 'false')
    await userEvent.type(input, 'Add a dark mode toggle')
    await expect(send).toBeEnabled()
    await userEvent.click(send)
    await expect(args.onSubmit).toHaveBeenCalledWith('Add a dark mode toggle', { mode: 'chat' })
    await expect(input).toHaveValue('')
    await expect(send).toBeDisabled()
  },
}

export const CommentBox = {
  args: { variant: 'comment', placeholder: 'Leave a comment...', submitLabel: 'Comment' },
  render: args => <Composer {...args} footerRight={<IconButton icon="attach" label="Attach files" size="sm" />} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const input = c.getByRole('textbox', { name: 'Leave a comment...' })
    await userEvent.type(input, 'Looks good to me')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(args.onSubmit).toHaveBeenCalledWith('Looks good to me', expect.anything())
    await expect(input).toHaveValue('')
    // whitespace alone never sends
    await userEvent.type(input, '   ')
    await expect(c.getByRole('button', { name: 'Comment' })).toBeDisabled()
  },
}

export const Submitting = {
  args: { modes: MODES, defaultValue: 'Refactor the billing worker to use queues', submitting: true },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const send = c.getByRole('button', { name: 'Send' })
    await expect(send).toBeDisabled()
    await expect(send).toHaveAttribute('aria-busy', 'true')
    c.getByRole('textbox').focus()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(args.onSubmit).not.toHaveBeenCalled()
  },
}

export const Disabled = {
  args: { modes: MODES, disabled: true, placeholder: 'Connect a repository to start' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('textbox')).toBeDisabled()
    await expect(c.getByRole('button', { name: 'Send' })).toBeDisabled()
  },
}
