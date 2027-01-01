import type { Meta, StoryObj } from '@storybook/react-vite'
import { useRef, useState } from 'react'
import { Button } from '../../actions/Button/Button.tsx'
import { Stack, Inline } from '../../primitives/Stack/Stack.tsx'
import { Text } from '../../primitives/Text/Text.tsx'
import { usePopover } from '../../../overlays/Popover/Popover.tsx'
import { Menu } from '../../../overlays/Menu/Menu.tsx'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { Composer, type ComposerProps, type ComposerSubmitOptions } from './Composer.tsx'
import { Select } from '../Select/Select.tsx'
import { IconButton } from '../../actions/IconButton/IconButton.tsx'

const MODES = [
  { id: 'chat', label: 'Chat', icon: 'compose' },
  { id: 'code', label: 'Code', icon: 'agent' },
]

const MODELS = [
  { value: 'opus', label: 'Opus 5.5', icon: 'sparkle' },
  { value: 'sonnet', label: 'Sonnet 5.5', icon: 'sparkle' },
  { value: 'haiku', label: 'Haiku 5.5', icon: 'sparkle' },
]

const PROJECTS = [
  { value: 'none', label: 'Project', icon: 'project' },
  { value: 'launch', label: 'Tax alert', icon: 'project' },
  { value: 'pricing', label: 'Pricing page', icon: 'project' },
]

const COMPUTERS = [{ id: 'ubuntu', name: 'Office desktop' }, { id: 'studio', name: 'Studio Mac', offline: true }]

function WorkFooter() {
  const [model, setModel] = useState('opus')
  const [project, setProject] = useState('none')
  return (
    <>
      <Select variant="ghost" size="sm" ariaLabel="Model" value={model} onChange={setModel} options={MODELS} />
      <Select variant="ghost" size="sm" ariaLabel="Project" value={project} onChange={setProject} options={PROJECTS} />
    </>
  )
}

interface DestinationProps {
  code: boolean
  onCode: () => void
}

function Destination({ code, onCode }: DestinationProps) {
  const more = usePopover<HTMLButtonElement>()
  const [chosen, setChosen] = useState('ubuntu')
  return (
    <>
      <Button kind="ghost" size="sm" icon="server" aria-pressed={code} onClick={onCode}>
        <span>{COMPUTERS.find(c => c.id === chosen)!.name}</span>
      </Button>
      <IconButton ref={more.ref} icon="more" size="sm" label="More destinations" aria-haspopup="menu" aria-expanded={more.open}
        pressed={more.open} onClick={more.toggle} />
      {more.open && <Menu anchor={more.anchor} onClose={more.close} width={null} items={[
        { header: 'Computers' },
        ...COMPUTERS.map(c => ({
          id: c.id, label: c.name, icon: 'server', radio: true, checked: c.id === chosen, trail: c.offline ? 'Offline' : undefined,
          onSelect: () => { setChosen(c.id); onCode() },
        })),
        { id: 'add', label: 'Add computer…', icon: 'computerAdd' },
      ]} />}
    </>
  )
}

const meta = {
  title: 'Organisms/Forms/Composer',
  id: 'components-forms-composer',
  component: Composer,
  args: {
    variant: 'prompt', defaultValue: '', placeholder: 'What would you like to build?', submitLabel: 'Send',
    disabled: false, submitting: false, allowEmpty: false, onChange: fn(), onSubmit: fn(), onModeChange: fn(),
  },
  argTypes: {
    variant: { control: 'inline-radio', options: ['prompt', 'comment', 'reply'], description: 'prompt: roomy, with mode pills above. comment: Linear\'s one-line box under an issue that grows as you write. reply: the same line, flush, for the foot of a comment card.' },
    leading: { control: false, description: 'An avatar before the text (comment and reply).' },
    value: { control: 'text', description: 'Controlled text. Leave unset to let the Composer keep its own (cleared after submit).' },
    defaultValue: { control: 'text', description: 'Starting text when uncontrolled.' },
    onChange: { description: 'Called with the new text on every keystroke.' },
    onSubmit: { description: 'Called with (text, { mode }) on the send button or ⌘↵ / Ctrl+↵, and with (text, { mode, background: true }) on ⌘⇧↵ when backgroundLabel is set.' },
    placeholder: { control: 'text', description: 'A short hint that goes away on the first keystroke. It names the box only when `label` is unset.' },
    label: { control: 'text', description: 'The box\'s accessible name. Keep it fixed per host, such as Message Legan or Reply, so it does not change with the placeholder or state.' },
    'aria-describedby': { control: false, table: { type: { summary: 'string' } }, description: 'Id of a line that says the current state, such as who is working. Screen readers read it after the name.' },
    modes: { control: false, table: { type: { summary: '{ id, label, icon? }[]' } } },
    mode: { control: 'text', description: 'Controlled mode id; defaults to the first mode.' },
    onModeChange: { description: 'Called with the picked mode id.' },
    modeTools: { control: false, table: { type: { summary: 'ReactNode' } }, description: 'Controls after the mode pills and a divider, such as the computer that takes the work and a More destinations menu. A ghost Button with aria-pressed reads as a pill like the chosen mode.' },
    footerLeft: { control: false, description: 'Controls at the bottom left, such as the model and project pickers.' },
    footerRight: { control: false, description: 'Controls before the send button, such as attach.' },
    submitLabel: { control: 'text', description: 'Accessible name and tooltip of the send button.' },
    enterSends: { control: 'boolean', description: 'Enter sends and Shift+Enter starts a new line, as in a chat. Off, ⌘↵ sends, as in a comment.' },
    backgroundLabel: { control: 'text', description: 'Names a second send on ⌘⇧↵ that starts the work without leaving the composer. The send tooltip lists both shortcuts.' },
    disabled: { control: 'boolean' },
    submitting: { control: 'boolean', description: 'Shows the send button busy and blocks another submit.' },
    allowEmpty: { control: 'boolean', description: 'Lets send work with no text, when something already attached, such as an issue, is the request.' },
    rows: { control: { type: 'number', min: 1, max: 12 }, description: 'Minimum height in lines (prompt 2, comment 1). Grows to 12 lines.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded', docs: { description: { component: 'A raised card with a growing text area and a round send button. Send stays off while the text is empty, unless allowEmpty is set, or while a submit is running. ⌘↵ or Ctrl+↵ submits, and so does Enter with enterSends.' } } },
  decorators: [Story => <div style={{ maxWidth: 700, margin: '40px auto' }}><Story /></div>],
} satisfies Meta<typeof Composer>

export default meta

type Story = StoryObj<typeof meta>

interface WriteMessageProps extends ComposerProps {
  context?: boolean
}

function WriteMessage({ context = false, attachments = false, ...args }: WriteMessageProps) {
  const [mode, setMode] = useState(args.mode ?? args.modes?.[0]?.id)
  const [messages, setMessages] = useState<{ text: string, files: string[] }[]>([])
  const [files, setFiles] = useState<string[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const menu = usePopover<HTMLButtonElement>()
  function send(text: string, meta: ComposerSubmitOptions) {
    args.onSubmit!(text, meta)
    setMessages(current => [...current, { text, files }])
    setFiles([])
  }
  function attach(name: string) {
    setFiles(current => current.includes(name) ? current : [...current, name])
  }
  return (
    <Stack gap={3}>
      <div role="log" aria-label={context ? 'Prompts' : 'Messages'}>
        {messages.map(({ text, files }, index) => (
          <Stack key={index} gap={1} padding={2}>
            <Text>{text}</Text>
            {files.map(name => <Text key={name} tone="muted" size="xs">{name}</Text>)}
          </Stack>
        ))}
      </div>
      {files.length > 0 && (
        <Inline wrap>
          {files.map(name =>
            <Button key={name} icon="close" size="sm" aria-label={'Remove ' + name}
              onClick={() => setFiles(files.filter(file => file !== name))}>{name}</Button>
          )}
        </Inline>
      )}
      <Composer {...args} onSubmit={send} mode={mode} onModeChange={id => { setMode(id); args.onModeChange!(id) }}
        modeTools={context && <Destination code={mode === 'code'} onCode={() => setMode('code')} />}
        footerLeft={context && <WorkFooter />}
        footerRight={context ? (
          <IconButton ref={menu.ref} icon="plus" label="Add context" aria-haspopup="menu"
            aria-expanded={menu.open} onClick={menu.toggle} disabled={args.disabled} />
        ) : attachments && (
          <IconButton icon="attach" label="Attach files" size="sm" onClick={() => picker.current!.click()} disabled={args.disabled} />
        )} />
      {attachments && <input hidden multiple type="file" aria-label="Choose files" ref={picker} onChange={e => {
        for (const file of e.target.files!) attach(file.name)
        e.target.value = ''
      }} />}
      {menu.open && <Menu label="Add context" anchor={menu.anchor} onClose={menu.close} items={
        ['Tax alert brief', 'Pricing FAQ', 'Release notes'].map(label => ({
          label, icon: 'docRow', checked: files.includes(label),
          onSelect: () => files.includes(label) ? setFiles(files.filter(file => file !== label)) : attach(label),
        }))
      } />}
    </Stack>
  )
}

export const Playground: Story = { render: args => <WriteMessage {...args} /> }

export const PromptWork: Story = {
  args: { modes: MODES },
  render: args => <WriteMessage {...args} context />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const input = c.getByRole('textbox', { name: 'What would you like to build?' })
    const send = c.getByRole('button', { name: 'Send' })
    await expect(send).toBeDisabled()
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    await expect(args.onModeChange).toHaveBeenCalledWith('chat')
    await expect(c.getByRole('radio', { name: 'Chat' })).toHaveAttribute('aria-checked', 'true')
    await expect(c.getByRole('radio', { name: 'Code' })).toHaveAttribute('aria-checked', 'false')
    await expect(c.getByRole('button', { name: 'Office desktop' })).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(c.getByRole('button', { name: 'More destinations' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Studio Mac/ }))
    await expect(c.getByRole('radio', { name: 'Code' })).toHaveAttribute('aria-checked', 'true')
    await expect(c.getByRole('button', { name: 'Studio Mac' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    await userEvent.click(c.getByRole('button', { name: 'Add context' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Tax alert brief' }))
    await expect(c.getByRole('button', { name: 'Remove Tax alert brief' })).toBeVisible()
    await userEvent.type(input, 'Add a dark mode toggle')
    await expect(send).toBeEnabled()
    await userEvent.click(send)
    await expect(args.onSubmit).toHaveBeenCalledWith('Add a dark mode toggle', { mode: 'chat' })
    await expect(c.getByRole('log')).toHaveTextContent('Tax alert brief')
    await expect(input).toHaveValue('')
    await expect(send).toBeDisabled()
  },
}

export const CommentBox: Story = {
  args: { variant: 'comment', placeholder: 'Leave a comment...', submitLabel: 'Comment' },
  render: args => <WriteMessage {...args} attachments />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const input = c.getByRole('textbox', { name: 'Leave a comment...' })
    await userEvent.upload(c.getByLabelText('Choose files'), new File(['Q1'], 'Brief.txt', { type: 'text/plain' }))
    await expect(c.getByRole('button', { name: 'Remove Brief.txt' })).toBeVisible()
    await userEvent.type(input, 'Looks good to me')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(args.onSubmit).toHaveBeenCalledWith('Looks good to me', expect.anything())
    await expect(c.getByRole('log')).toHaveTextContent('Brief.txt')
    await expect(input).toHaveValue('')
    await userEvent.type(input, '   ')
    await expect(c.getByRole('button', { name: 'Comment' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    await expect(input).not.toHaveFocus()
    await expect(input).toHaveValue('   ')
  },
}

export const Submitting: Story = {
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

export const Disabled: Story = {
  args: { modes: MODES, disabled: true, placeholder: 'Connect a repository to start' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('textbox')).toBeDisabled()
    await expect(c.getByRole('button', { name: 'Send' })).toBeDisabled()
  },
}

export const AllowEmpty: Story = {
  name: 'Send with no text',
  args: { modes: MODES, placeholder: 'Add instructions for ADV-84 (optional)', allowEmpty: true },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const send = c.getByRole('button', { name: 'Send' })
    await expect(send).toBeEnabled()
    await userEvent.click(send)
    await expect(args.onSubmit).toHaveBeenCalledWith('', expect.anything())
  },
}

export const EnterSends: Story = {
  name: 'Enter sends, ⌘⇧↵ without opening',
  args: { modes: MODES, submitLabel: 'Start chat', enterSends: true, backgroundLabel: 'Start without opening' },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const input = c.getByRole('textbox', { name: 'What would you like to build?' })
    await userEvent.type(input, 'Plan the launch{Shift>}{Enter}{/Shift}Keep it short')
    await expect(input).toHaveValue('Plan the launch\nKeep it short')
    await expect(args.onSubmit).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    await expect(args.onSubmit).toHaveBeenCalledWith('Plan the launch\nKeep it short', { mode: 'chat' })
    await expect(input).toHaveValue('')
    await userEvent.type(input, 'Draft the FAQ')
    await userEvent.keyboard('{Control>}{Shift>}{Enter}{/Shift}{/Control}')
    await expect(args.onSubmit).toHaveBeenLastCalledWith('Draft the FAQ', { mode: 'chat', background: true })
    await userEvent.type(input, 'Check the shortcuts')
    await userEvent.tab()
    await expect(c.getByRole('button', { name: 'Start chat' })).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Start chat↵Start without openingCtrlShift↵')
  },
}

export const EnterOnTouch: Story = {
  name: 'On a touch keyboard Enter starts a new line and Send sends',
  args: { submitLabel: 'Start chat', enterSends: true },
  beforeEach: () => {
    const real = window.matchMedia
    window.matchMedia = query => real.call(window, query.replace('(pointer: coarse)', '(min-width: 0px)'))
    return () => { window.matchMedia = real }
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const input = c.getByRole('textbox', { name: 'What would you like to build?' })
    await userEvent.type(input, 'Sửa ba chỗ:{Enter}Đổi ngày')
    await expect(input).toHaveValue('Sửa ba chỗ:\nĐổi ngày')
    await expect(args.onSubmit).not.toHaveBeenCalled()
    await userEvent.tab()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent(/^Start chat$/)
    await userEvent.click(c.getByRole('button', { name: 'Start chat' }))
    await expect(args.onSubmit).toHaveBeenCalledTimes(1)
    await userEvent.type(input, 'With a keyboard{Control>}{Enter}{/Control}')
    await expect(args.onSubmit).toHaveBeenCalledTimes(2)
  },
}

export const FixedName: Story = {
  name: 'Fixed name and state line',
  args: { placeholder: 'Ask Legan…', label: 'Message Legan', 'aria-describedby': 'composer-state' },
  render: args => (
    <Stack gap={2}>
      <Text id="composer-state" size="sm" tone="muted">Legan is working on ADV-84</Text>
      <Composer {...args} />
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole('textbox', { name: 'Message Legan' })
    await expect(box).toHaveAttribute('placeholder', 'Ask Legan…')
    await expect(box).toHaveAccessibleDescription('Legan is working on ADV-84')
    await userEvent.type(box, 'Draft the brief')
    await expect(within(canvasElement).getByRole('textbox', { name: 'Message Legan' })).toBe(box)
  },
}

export const SendReason: Story = {
  name: 'Send with a reason',
  args: { modes: MODES, defaultValue: 'Draft the FAQ', submitReason: 'Add a computer so Legan can start.' },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const send = c.getByRole('button', { name: 'Send' })
    await expect(send).toHaveAccessibleDescription('Add a computer so Legan can start.')
    await expect(c.getByRole('textbox')).toHaveAccessibleDescription('Add a computer so Legan can start.')
    await userEvent.click(send)
    await expect(args.onSubmit).toHaveBeenCalledWith('Draft the FAQ', expect.anything())
    await expect(c.getByText('Add a computer so Legan can start.', { selector: '.sr-only' }).closest('.composer-card')).toBeTruthy()
  },
}

export const SendReasonHeld: Story = {
  name: 'Send held, with its reason',
  args: { modes: MODES, defaultValue: 'Draft the FAQ', submitting: true, submitReason: 'Uploading 2 files…' },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const send = c.getByRole('button', { name: 'Send' })
    await expect(send).toBeEnabled()
    await expect(send).toHaveAttribute('aria-disabled', 'true')
    await userEvent.hover(send)
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Uploading 2 files…')
    await userEvent.click(send)
    await expect(args.onSubmit).not.toHaveBeenCalled()
  },
}

export const Attachments: Story = {
  name: 'Chips inside the card',
  args: { modes: MODES, attachments: <div role="group" aria-label="Attached files"><Button size="sm" variant="ghost">brief.pdf</Button></div> },
  play: async ({ canvasElement }) => {
    const group = within(canvasElement).getByRole('group', { name: 'Attached files' })
    await expect(group.closest('.composer-card')).toBeTruthy()
  },
}
