import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import type { ProjectFile } from '../../../../../shared/index.ts'
import { update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { backToTop } from '../../../design-system/testing/backToTop.ts'

const meta = { title: 'Pages/Factory documents, worst case', id: 'pages-factory-documents-worst', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PROJECT = 'q1-launch'
const LIST = `/factory/${PROJECT}/documents`

const file = (id: string, name: string, more: Partial<ProjectFile> = {}): ProjectFile =>
  ({ id, name, kind: 'pdf', size: 245_000, addedAt: '2027-01-12', addedBy: 'mv', usedByLegan: true, ...more })
const withFiles = (files: ProjectFile[]) => update(s => ({ projects: s.projects.map(one => one.id === PROJECT ? { ...one, files } : one) }))

export const ManyFiles: Story = {
  ...page(LIST, { setup: () => withFiles(Array.from({ length: 200 }, (_, i) => file(`f-${i}`, `Hóa đơn ${i + 1}.pdf`))) }),
  name: '200 files are not all drawn at once',
  play: async ({ canvasElement }) => {
    const files = within(await within(canvasElement).findByRole('group', { name: 'Files' }))
    await expect(files.getByRole('button', { name: 'Show all 200' })).toBeVisible()
    await expect(files.queryByText('Hóa đơn 200.pdf')).toBeNull()
    await userEvent.click(files.getByRole('button', { name: 'Show all 200' }))
    await expect(await files.findByText('Hóa đơn 200.pdf')).toBeInTheDocument()
    await backToTop(files.getByText('Hóa đơn 1.pdf'))
  },
}
