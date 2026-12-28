import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { useState } from 'react'
import { Button, OverlayHost } from '../../design-system/index.ts'
import { FileDialog, type TextRead } from './FileDialog.tsx'
import './FileView.tsx'

export default {
  title: 'Checks/File preview',
  tags: ['!autodocs'],
} satisfies Meta

type Story = StoryObj

function Preview({ read }: { read: TextRead }) {
  const [open, setOpen] = useState(false)
  return (
    <OverlayHost>
      <Button icon="file" onClick={() => setOpen(true)}>Plan.pdf</Button>
      {open && <FileDialog name="Plan.pdf" href="/files/plan" read={read} onClose={() => setOpen(false)} />}
    </OverlayHost>
  )
}

export const Stored: Story = {
  render: () => <Preview read={{ status: 'ok', lines: ['Workshop schedule'] }} />,
  play: async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Plan.pdf' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Plan.pdf' }))
    await waitFor(() => expect(dialog.getByText('Workshop schedule')).toBeVisible())
    await expect(dialog.getByRole('link', { name: 'Download' })).toHaveAttribute('href', '/files/plan')
  },
}

export const Gone: Story = {
  render: () => <Preview read={{ status: 'error', errorStatus: 404, lines: [] }} />,
  play: async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Plan.pdf' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Plan.pdf' }))
    await waitFor(() => expect(dialog.getByText('This file does not exist.')).toBeVisible())
    await expect(dialog.queryByText('Download')).toBeNull()
  },
}
