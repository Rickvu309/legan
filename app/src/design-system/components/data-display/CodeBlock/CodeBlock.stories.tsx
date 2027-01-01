import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { withTestClipboard } from '../../../docs/withTestClipboard.ts'
import { CodeBlock, InlineCode } from './CodeBlock.tsx'

const sample = `export function sendLaunchEmail(audience) {
  const draft = legan.draft({ template: 'q1-launch', audience })
  return draft.requestReview({ reviewer: 'ln' })
}`

const meta = {
  title: 'Molecules/Data display/Code block',
  id: 'components-data-display-codeblock',
  component: CodeBlock,
  args: { code: sample, language: 'js', filename: 'launch.js', lineNumbers: false, copyable: true, showCopy: false },
  argTypes: {
    code: { control: 'text', description: 'The source, shown as is. A trailing newline is dropped.' },
    language: { control: 'text', description: 'A short language name shown in the head, like js or sql.' },
    filename: { control: 'text', description: 'File name shown in the head.' },
    lineNumbers: { control: 'boolean', description: 'Show faint line numbers in a gutter.' },
    copyable: { control: 'boolean', description: 'Show the Copy button; it confirms with "Copied".' },
    showCopy: { control: 'boolean', if: { arg: 'copyable' }, description: 'Keep Copy visible instead of showing it on hover, for a command the reader came to copy.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: "Linear's editor code block: 12px padding, 1.4em lines, monospace, and a Copy button on hover. InlineCode is the inline span for prose." } } },
  decorators: [Story => <div style={{ width: 'min(520px, 100%)' }}><Story /></div>],
} satisfies Meta<typeof CodeBlock>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const WithLineNumbers: Story = { args: { lineNumbers: true } }

export const InlineCodeDemo: Story = {
  render: () => (
    <p style={{ fontSize: 14, lineHeight: '22px', color: 'var(--body)' }}>
      Run <InlineCode>npm run deploy</InlineCode> from <InlineCode>app/</InlineCode> to publish. Legan reads <InlineCode>seed.js</InlineCode> on first load.
    </p>
  ),
}

export const Copyable: Story = {
  args: { filename: undefined, language: 'sh', code: 'npm run test:stories' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await withTestClipboard(async user => {
      await user.click(c.getByRole('button', { name: 'Copy code' }))
      await expect(await c.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
      await expect(await navigator.clipboard.readText()).toBe('npm run test:stories')
    })
  },
}

export const CommandToCopy: Story = {
  name: 'Command to copy',
  args: { filename: 'Terminal', language: undefined, code: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=ABCD2345 bash', showCopy: true },
  play: async ({ canvasElement }) => {
    const copy = within(canvasElement).getByRole('button', { name: 'Copy code' })
    await expect(getComputedStyle(copy).opacity).toBe('1')
  },
}

export const WideLines: Story = {
  name: 'Lines wider than the block',
  args: { filename: undefined, language: undefined, code: 'legan start --folder /home/office/ho-so/2026/12/phu-luc-bien-ban-ban-giao --agent claude --model sonnet --quiet' },
  render: args => <div data-testid="box" style={{ width: 280 }}><CodeBlock {...args} /></div>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const lines = canvasElement.querySelector<HTMLElement>('.cblock-pre')!
    await waitFor(() => expect(c.getByRole('group', { name: 'Code' })).toBe(lines))
    lines.focus()
    await expect(lines).toHaveFocus()
    const box = c.getByTestId('box')
    box.style.width = '1200px'
    await waitFor(() => expect(lines).not.toHaveAttribute('tabindex'))
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    box.style.width = '280px'
    await waitFor(() => expect(lines).toHaveAttribute('tabindex', '0'))
  },
}
