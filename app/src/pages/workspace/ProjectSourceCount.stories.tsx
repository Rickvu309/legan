import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Project source count',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

const setup = () => update(s => ({
  projects: s.projects.map(p => p.id !== 'q1-launch' ? p : {
    ...p,
    resources: [],
    files: [{ id: 'brief', name: 'Brief.pdf', kind: 'pdf', size: 2048, addedAt: '2026-12-16', addedBy: 'me', usedByLegan: true, text: 'waiting' }],
  }),
}))

export const ProjectSourceCount: StoryObj<typeof meta> = {
  ...page('/project/q1-launch', { setup }),
  name: 'Sources count while a file waits for text',
  play: async ({ canvasElement }) => {
    const sources = within(await within(canvasElement).findByRole('region', { name: 'Sources' }))
    await expect(sources.getByText(/Legan can’t read this file right now/)).toBeVisible()
    await expect(sources.getByText('1, Legan reads 0')).toBeVisible()
  },
}
