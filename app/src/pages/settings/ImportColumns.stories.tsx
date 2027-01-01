import type { Meta, StoryObj } from '@storybook/react-vite'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Import columns',
  id: 'pages-import-columns',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

export const ExactFields: StoryObj<typeof meta> = {
  ...page('/settings/import/map', {
    setup: () => {
      update({
        importDraft: {
          file: 'tasks.csv', source: 'CSV file', headers: ['Task ID', 'Title', 'Updated', 'Due date'],
          rows: [['1042', 'Review the lease', '2027-01-10', '2027-01-22']],
        },
      })
    },
  }),
  name: 'Map columns by exact field name',
}
