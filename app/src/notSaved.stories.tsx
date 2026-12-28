import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, waitFor, within } from 'storybook/test'
import { toast } from './design-system/index.ts'
import { getState } from './lib/store.ts'
import { tellNotSaved, type RefusingClient } from './notSaved.ts'
import { page, pageParameters } from './pages/StoryPage.tsx'

const meta = {
  title: 'App/Not saved',
  tags: ['!autodocs'],
  parameters: { ...pageParameters, docs: { description: { component: 'One notice when the server refuses a change that no other place reports.' } } },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const LabelNotSaved: Story = {
  ...page('/settings/labels'),
  name: 'A label the server refused to change is named, after a try',
  play: async ({ canvasElement }) => {
    const [label] = getState().labels
    const { id, name } = label!
    await expect((await within(canvasElement).findAllByText(name))[0]).toBeVisible()
    let tell: Parameters<RefusingClient['onRefused']>[0] = () => {}
    tellNotSaved({ onRefused: fn => { tell = fn; return () => {} } }, () => name, text => toast(text, { tone: 'error', replaceKey: 'not-saved' }))
    tell({ op: 'patch', collection: 'labels', id, data: { name: 'Other' } }, 'server_owned')
    await waitFor(() => expect(screen.getByText(`Your change to the label “${name}” wasn’t saved. It can’t be changed here.`)).toBeVisible())
  },
}
