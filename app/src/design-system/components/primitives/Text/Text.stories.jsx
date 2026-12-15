import { expect, within } from 'storybook/test'
import { Text } from './Text.jsx'
import { Stack } from '../Stack/Stack.jsx'

export default {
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
}

export const Playground = {
  args: { children: 'Draft the Q1 launch email', size: 'sm', weight: 'medium', tone: 'heading' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByText('Draft the Q1 launch email')).toBeInTheDocument()
  },
}

export const Workspace = {
  render: () => (
    <Stack gap={3} style={{ maxWidth: 560 }}>
      <Text variant="id" tone="muted">MKT-126</Text>
      <Text as="h2" variant="title" tone="heading">Draft the Q1 launch email</Text>
      <Text as="p" variant="reading">Check the audience and schedule the email for Thursday.</Text>
      <Text as="h3" variant="editor-heading" tone="heading">Before sending</Text>
      <Text as="p" variant="reading">Review the links and the <em>reply-to</em> address.</Text>
      <Text as="h3" variant="section" tone="heading">Activity</Text>
      <Text variant="caption" tone="muted">Minh Quân Vũ updated the draft</Text>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await document.fonts.ready
    const title = getComputedStyle(c.getByText('Draft the Q1 launch email'))
    await expect(title.fontVariationSettings).toBe('"opsz" 32')
    await expect(title.lineHeight).toBe('32px')
    await expect(getComputedStyle(c.getByText('MKT-126')).fontFeatureSettings).toContain('tnum')
    const italic = getComputedStyle(c.getByText('reply-to'))
    await expect(italic.fontStyle).toBe('italic')
    await expect([...document.fonts].some(f => f.family === 'Inter Variable' && f.style === 'italic' && f.status === 'loaded')).toBe(true)
  },
}

export const Scale = {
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
      <Text size="2xs" mono tabular tone="caption">MKT-1, 11px mono tabular</Text>
    </Stack>
  ),
}

export const Tones = {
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
