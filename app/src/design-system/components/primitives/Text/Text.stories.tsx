import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { Text } from './Text.tsx'
import { Stack } from '../Stack/Stack.tsx'
import { breakable } from './breakable.tsx'
import { readAx } from '../../../testing/accessibility.ts'

const meta = {
  title: 'Atoms/Primitives/Text',
  id: 'components-primitives-text',
  component: Text,
  parameters: { docs: { description: { component: 'Choose a variant to match text in the workspace, including optical size, number spacing and line height. Leave it unset to control size and weight. The as prop selects the HTML element in either case.' } } },
  argTypes: {
    variant: {
      control: 'select',
      options: ['', 'title', 'editor-heading', 'section', 'reading', 'caption', 'id', 'card-id'],
      description: 'Sets the complete type style. The empty option restores size and weight controls.',
    },
    size: { control: 'select', options: ['2xs', 'xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl'] },
    weight: { control: 'select', options: ['regular', 'normal', 'medium', 'semibold'] },
    tone: { control: 'select', options: ['heading', 'body', 'muted', 'caption', 'accent', 'error'] },
  },
} satisfies Meta<typeof Text>
export default meta
type Story = StoryObj<typeof meta>

export const Playground: Story = {
  args: { children: 'Draft the client tax alert', size: 'sm', weight: 'medium', tone: 'heading' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByText('Draft the client tax alert')).toBeInTheDocument()
  },
}

export const Workspace: Story = {
  render: () => (
    <Stack gap={3} style={{ maxWidth: 560 }}>
      <Text variant="id" tone="muted">ADV-126</Text>
      <Text as="h2" variant="title" tone="heading">Draft the client tax alert</Text>
      <Text as="p" variant="reading">Check the audience and schedule the email for Thursday.</Text>
      <Text as="h3" variant="editor-heading" tone="heading">Before sending</Text>
      <Text as="p" variant="reading">Review the links and the <em>reply-to</em> address.</Text>
      <Text as="h3" variant="section" tone="heading">Activity</Text>
      <Text variant="caption" tone="muted">Tuấn Đỗ updated the draft</Text>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await document.fonts.ready
    const title = getComputedStyle(c.getByText('Draft the client tax alert'))
    await expect(title.fontVariationSettings).toBe('"opsz" 32')
    await expect(title.lineHeight).toBe('32px')
    await expect(getComputedStyle(c.getByText('ADV-126')).fontFeatureSettings).toContain('tnum')
    const italic = getComputedStyle(c.getByText('reply-to'))
    await expect(italic.fontStyle).toBe('italic')
    await expect([...document.fonts].some(f => f.family === 'Inter Variable' && f.style === 'italic' && f.status === 'loaded')).toBe(true)
  },
}

export const Scale: Story = {
  render: () => (
    <Stack gap={2}>
      <Text as="h1" size="3xl" weight="semibold" tone="heading">Display heading 32px</Text>
      <Text as="h2" size="2xl" weight="semibold" tone="heading">Document title 24px</Text>
      <Text as="h3" size="xl" weight="semibold" tone="heading">Modal title 20px</Text>
      <Text size="lg" weight="semibold" tone="heading">Section heading 15px</Text>
      <Text size="lg" weight="normal" tone="body">Issue description 15px</Text>
      <Text size="md" weight="regular" tone="body">Supporting text 14px</Text>
      <Text size="sm" weight="medium" tone="heading">List row title 13px</Text>
      <Text size="xs" weight="normal" tone="muted">Metadata caption 12px</Text>
      <Text size="2xs" mono tabular tone="caption">ADV-1, 11px mono tabular</Text>
    </Stack>
  ),
}

export const Tones: Story = {
  render: () => (
    <Stack gap={2}>
      <Text tone="heading" weight="medium">Heading role</Text>
      <Text tone="body">Body role</Text>
      <Text tone="muted">Muted role</Text>
      <Text tone="caption">Caption role</Text>
      <Text tone="accent" weight="medium">Accent role (Legan Green)</Text>
      <Text tone="error" weight="medium">Error role</Text>
    </Stack>
  ),
}

const SHAPES = [
  { kind: 'A word broken by wbr only', word: 'BaoCaoTaiChinh_Quy4_2026.xlsx', wraps: true },
  { kind: 'A word broken by wbr with a glued dash', word: 'customer-notes.md', wraps: true },
  { kind: 'A word with a glued dash only', word: '-HAR2026BAOCAOQUY4', wraps: false },
]
const HIDDEN = /[\u00ad\u200b-\u200f\u2060\ufeff]/

function copied(node: Node) {
  const range = document.createRange()
  range.selectNodeContents(node)
  const selection = getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  const text = selection.toString()
  selection.removeAllRanges()
  return text
}

function lineStarts(node: Node) {
  const chars: { ch: string, top: number }[] = []
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  for (let text = walk.nextNode() as Text | null; text; text = walk.nextNode() as Text | null) {
    for (let i = 0; i < text.length; i++) {
      const range = document.createRange()
      range.setStart(text, i)
      range.setEnd(text, i + 1)
      chars.push({ ch: text.data[i]!, top: range.getBoundingClientRect().top })
    }
  }
  return chars.flatMap((c, i) => i && c.top > chars[i - 1]!.top + 2 ? [{ before: chars.slice(0, i).map(x => x.ch).join(''), next: c.ch }] : [])
}

export const BreakableNames: Story = {
  name: 'A long word broken for wrapping keeps its plain text as a control name, as read text and when copied, and still breaks before its separators',
  parameters: { controls: { disable: true } },
  render: () => (
    <Stack gap={4}>
      {SHAPES.map(({ kind, word }) => (
        <section key={word} aria-label={kind}>
          <Stack gap={2} align="start">
            <button type="button">{breakable(word)} 325 B</button>
            <a href="#files">{breakable(word)} 325 B</a>
            <p style={{ margin: 0 }}>{breakable(word)}</p>
            <p style={{ margin: 0, width: 80 }}>{breakable(word)}</p>
          </Stack>
        </section>
      ))}
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const { kind, word, wraps } of SHAPES) {
      const shape = within(c.getByRole('region', { name: kind }))
      const [wide, narrow] = shape.getAllByRole('paragraph')
      const read = await readAx(wide!)
      if (read) await expect(read.text, kind + ': Chromium reads the plain text').toBe(word)
      const copy = copied(wide!)
      await expect(copy, kind + ': copying gives the plain text').toBe(word)
      await expect(HIDDEN.test(copy), kind + ': the copy holds no hidden characters').toBe(false)
      const starts = lineStarts(narrow!)
      await expect(starts.length > 0, kind + (wraps ? ': the narrow line wraps' : ': the narrow line has nowhere to wrap')).toBe(wraps)
      for (const { before, next } of starts) {
        await expect('_.-'.includes(next) && !before.endsWith('-'), kind + ': a line starts at a separator and keeps a glued dash whole, after "' + before.slice(-8) + '"').toBe(true)
      }
    }
    const names: Record<string, string> = {}
    for (const { kind } of SHAPES) {
      const shape = within(c.getByRole('region', { name: kind }))
      for (const control of [shape.getByRole('button'), shape.getByRole('link')]) {
        const read = await readAx(control)
        if (read) names[kind + ', ' + read.role] = read.name
      }
    }
    if (Object.keys(names).length) await expect(names, 'Chromium names each button and link with the plain text, and read ' + JSON.stringify(names)).toEqual(Object.fromEntries(SHAPES.flatMap(({ kind, word }) => ['button', 'link'].map(role => [kind + ', ' + role, word + ' 325 B']))))
  },
}
