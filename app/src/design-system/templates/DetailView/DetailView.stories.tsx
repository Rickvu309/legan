import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { DetailView, type DetailViewProps } from './DetailView.tsx'
import { Frame } from '../Frame/Frame.tsx'
import { Panel, Crumbs } from '../../layout/Panel/Panel.tsx'
import { PropertyList, PropertyRow, PropertySection } from '../../layout/PropertyList/PropertyList.tsx'
import { ActivityItem, ActivityTimeline } from '../../layout/ActivityTimeline/ActivityTimeline.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { StatusIcon, STATUSES, statusLabel } from '../../components/data-display/Status/Status.tsx'
import { PriorityIcon } from '../../components/data-display/Priority/Priority.tsx'
import { ActionMenu } from '../../overlays/ActionMenu/ActionMenu.tsx'

function Brief(args: DetailViewProps) {
  const [status, setStatus] = useState('in-progress')
  return (
    <Panel title={<Crumbs items={[{ label: 'Briefs' }, { label: 'Halcyon engagement' }]} />}>
      <DetailView {...args}
        header={<Text as="h1" variant="title" tone="heading">Draft the engagement letter for Halcyon</Text>}
        inspector={(
          <PropertyList>
            <PropertySection title="Properties">
              <ActionMenu label="Change status" width={220} items={STATUSES.map(item => ({
                id: item.id, label: item.label, iconNode: <StatusIcon status={item.id} />, radio: true,
                checked: item.id === status, onSelect: () => setStatus(item.id),
              }))}>
                <PropertyRow icon={<StatusIcon status={status} />} label="Status">{statusLabel(status)}</PropertyRow>
              </ActionMenu>
              <PropertyRow icon={<PriorityIcon priority="high" />} label="Priority">High</PropertyRow>
              <PropertyRow icon="calendar" label="Due date">Jan 24</PropertyRow>
            </PropertySection>
          </PropertyList>
        )}
        footer={(
          <ActivityTimeline title="Activity">
            <ActivityItem actor="mv" action="created the brief" time="2h ago" />
            <ActivityItem actor="legan" time="1h ago">Pulled the fee schedule and scope from the intake answers.</ActivityItem>
          </ActivityTimeline>
        )}>
        <Text as="p" variant="reading">
          Halcyon signed the intake form on Monday. The letter covers the advisory scope, the fixed fee for the first
          quarter and the conflict check we ran against Northwind. Keep the tone plain and confirm the start date.
        </Text>
      </DetailView>
    </Panel>
  )
}

const meta = {
  title: 'Templates/Detail view',
  id: 'templates-detail-view',
  component: DetailView,
  args: { inspectorLabel: 'Details', foldAt: 900, defaultInspectorOpen: false },
  argTypes: {
    header: { control: false, table: { type: { summary: 'ReactNode' } }, description: 'Title area at the top of the reading column.' },
    children: { control: false, table: { type: { summary: 'ReactNode' } }, description: 'Main reading column, capped at 610px.' },
    inspector: { control: false, table: { type: { summary: 'ReactNode' } }, description: 'Right column, 363px wide. Below foldAt it folds behind a toggle.' },
    footer: { control: false, table: { type: { summary: 'ReactNode' } }, description: 'Optional end of the reading column, such as activity.' },
    inspectorLabel: { control: 'text', description: 'Names the inspector landmark and its toggle.' },
    foldAt: { control: { type: 'range', min: 600, max: 1200, step: 20 }, description: 'Container width in pixels below which the inspector folds.' },
    defaultInspectorOpen: { control: 'boolean', description: 'Whether the folded inspector starts open.' },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A detail page with a reading column and a right inspector. It measures its own container, so the inspector also folds inside a narrow panel.' } } },
  decorators: [Story => <Frame style={{ height: 640, paddingLeft: 'var(--panel-gutter)' }}><Story /></Frame>],
  render: args => <Brief {...args} />,
} satisfies Meta<typeof DetailView>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Wide: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('complementary', { name: 'Details' })).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Show details' })).toBeNull()
  },
}

export const Folded: Story = {
  decorators: [Story => <div style={{ width: 720, maxWidth: '100%' }}><Story /></div>],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const toggle = await c.findByRole('button', { name: 'Show details' })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(c.queryByRole('complementary', { name: 'Details' })).toBeNull()
  },
}

export const FoldedOpen: Story = {
  name: 'Folded, open',
  decorators: Folded.decorators,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const heading = c.getByRole('heading', { name: /engagement letter/ })
    const before = heading.getBoundingClientRect()
    const toggle = await c.findByRole('button', { name: 'Show details' })
    await userEvent.click(toggle)
    const inspector = await c.findByRole('complementary', { name: 'Details' })
    await waitFor(() => expect(inspector).toBeVisible())
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(c.getByRole('button', { name: /Status/ })).toHaveFocus())
    const after = heading.getBoundingClientRect()
    await expect(after.top).toBe(before.top)
    await expect(after.left).toBe(before.left)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.queryByRole('complementary', { name: 'Details' })).toBeNull())
    await expect(c.getByRole('button', { name: 'Show details' })).toHaveFocus()
  },
}
