import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { OverlayHost, Stack } from '../../design-system/index.ts'
import { FileRow } from './FileView.tsx'

export default {
  title: 'Checks/File row',
  tags: ['!autodocs'],
} satisfies Meta

type Story = StoryObj

const open = fn()
const menu = async (row: HTMLElement) => {
  await userEvent.pointer({ keys: '[MouseRight]', target: row })
  return within(await screen.findByRole('menu')).getAllByRole('menuitem').map(item => item.textContent)
}

export const OpenAndClosed: Story = {
  render: () => (
    <OverlayHost>
      <Stack gap={2}>
        <FileRow variant="plain" used file={{ fileId: 'file_open', name: 'Price list.xlsx', kind: 'xlsx', size: 48213 }} onOpen={open} onRemove={() => {}} />
        <FileRow variant="plain" used file={{ fileId: 'file_closed', name: 'Contract with every appendix and the signed cover letter.docx', kind: 'docx', closed: true }} onOpen={open} onRemove={() => {}} />
        <FileRow variant="plain" file={{ fileId: 'file_old', name: 'Notes.txt' }} onOpen={open} onRemove={() => {}} />
      </Stack>
    </OverlayHost>
  ),
  play: async ({ canvasElement }) => {
    const rows = within(canvasElement)
    await expect(rows.getByRole('button', { name: /^Price list\.xlsx 47 KB, used by Legan/ })).toBeVisible()
    await expect(rows.getByRole('button', { name: /^Notes\.txt/ })).toBeVisible()
    await expect(rows.queryByRole('button', { name: /^Contract/ })).toBeNull()
    await expect(rows.getByText('You can’t open this file')).toBeVisible()
    await expect(await menu(rows.getByText(/^Contract/))).toEqual(['Delete file'])
  },
}
