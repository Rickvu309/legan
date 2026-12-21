import type { Meta, StoryObj } from '@storybook/react-vite'
import { Skeleton, SkeletonRow, SkeletonCard } from './Skeleton.tsx'

const meta = {
  title: 'Atoms/Feedback/Skeleton',
  id: 'components-feedback-skeleton',
  component: Skeleton,
  args: { shape: 'line', width: 180 },
  argTypes: {
    shape: { control: 'inline-radio', options: ['line', 'circle', 'rect'], description: 'line for text, circle for avatars and icons, rect for blocks.' },
    width: { control: 'text', description: 'Width in px or any CSS length. A circle uses it as its diameter.' },
    height: { control: 'text', description: 'Height in px or any CSS length. Lines default to 8px, rects to 40px.' },
    radius: { control: 'text', description: 'Overrides the corner radius.' },
    className: { table: { disable: true } },
    style: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'Placeholders that hold the shape of content while it loads. They pulse gently and stand still under reduced motion. SkeletonRow follows the 44px list row; SkeletonCard follows the board card.' } } },
} satisfies Meta<typeof Skeleton>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Shapes: Story = {
  render: () => (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 16 }}>
      <Skeleton width={160} />
      <Skeleton shape="circle" width={24} />
      <Skeleton shape="rect" width={120} height={56} />
    </div>
  ),
}
export const ListRows: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => <div style={{ padding: '8px 0', background: 'var(--panel)' }}>{['52%', '38%', '61%', '44%', '30%'].map((w, i) => <SkeletonRow key={i} titleWidth={w} />)}</div>,
}
export const BoardCards: Story = {
  render: () => <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 'min(320px, 100%)', padding: 8, borderRadius: 12, background: 'var(--shell)' }}><SkeletonCard /><SkeletonCard titleWidth="54%" /><SkeletonCard titleWidth="64%" /></div>,
}
