import { expect, within } from 'storybook/test'
import { Text } from './Text.jsx'
import { Stack } from '../Stack/Stack.jsx'

export default {
  title: 'Components/Primitives/Text',
  component: Text,
  argTypes: {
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

export const Scale = {
  render: () => (
    <Stack gap={2}>
      <Text as="h1" size="3xl" weight="semibold" tone="heading">Document title 32px</Text>
      <Text as="h2" size="2xl" weight="semibold" tone="heading">Page heading 24px</Text>
      <Text as="h3" size="xl" weight="semibold" tone="heading">Modal title 20px</Text>
      <Text size="lg" weight="semibold" tone="heading">Section heading 15px</Text>
      <Text size="md" weight="regular" tone="body">Long-form description 14px</Text>
      <Text size="sm" weight="medium" tone="heading">List row title 13px</Text>
      <Text size="xs" weight="medium" tone="muted">Metadata caption 12px</Text>
      <Text size="2xs" mono tabular tone="caption">MKT-1 · 11px mono tabular</Text>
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
