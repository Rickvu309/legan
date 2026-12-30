import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, within } from 'storybook/test'
import { reset } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { Editor } from './Editor.tsx'

const meta = {
  title: 'Pages/Markdown paste',
  id: 'pages-markdown-paste',
  tags: ['!autodocs'],
  component: Editor,
  parameters: pageParameters,
  args: { initial: [{ id: 'start', type: 'p', text: '' }], onChange: fn() },
  beforeEach: () => { reset() },
  render: args => <div style={{ width: 'min(640px, 90vw)', padding: 40 }}><Editor {...args} /></div>,
} satisfies Meta<typeof Editor>

export default meta

export const PriceList: StoryObj<typeof meta> = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole('textbox')
    field.focus()
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'See [coffee](https://example.org/wiki/Coffee_(drink)).\n\n| Product | Cost |\n| --- | ---: |\n| A \\| B | 12 |\n| - | - |\n| C | 18 |')
    field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    await expect(await canvas.findByRole('link', { name: 'coffee' })).toHaveAttribute('href', 'https://example.org/wiki/Coffee_(drink)')
    await expect(canvas.getByRole('textbox', { name: 'Row 2, column 1' })).toHaveTextContent('A | B')
    await expect(canvas.getByRole('textbox', { name: 'Row 3, column 2' })).toHaveTextContent('-')
  },
}
