import type { Meta, StoryObj } from '@storybook/react-vite'
import { useRef } from 'react'
import { expect, userEvent, within } from 'storybook/test'
import { Button } from '../components/actions/Button/Button.tsx'
import { Input } from '../components/forms/Input/Input.tsx'
import { Stack } from '../components/primitives/Stack/Stack.tsx'
import { useHotkey } from '../hooks/useHotkey.ts'

const meta = {
  parameters: { layout: 'padded', docs: { description: { component: 'J and K move through a list as the arrows do, so the row they reach shows the focus ring. Typing those letters in a field changes nothing.' } } },
  title: 'Foundations/List keys',
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

function Orders() {
  const list = useRef<HTMLDivElement>(null)
  const move = (step: number) => {
    const rows = [...list.current!.querySelectorAll('button')]
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    rows[Math.max(0, Math.min(rows.length - 1, at + step))]?.focus()
  }
  useHotkey('j', () => move(1))
  useHotkey('k', () => move(-1))
  return (
    <Stack gap={2}>
      <Input aria-label="Search" placeholder="Search" />
      <Stack ref={list} gap={1}>{['WO-4', 'WO-6', 'WO-7'].map(key => <Button key={key} kind="ghost">{key}</Button>)}</Stack>
    </Stack>
  )
}

export const JShowsTheRow: Story = {
  render: () => <Orders />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = (name: string) => c.getByRole('button', { name })
    await userEvent.click(row('WO-4'))
    await expect(getComputedStyle(row('WO-4')).outlineStyle).toBe('none')
    await userEvent.keyboard('j')
    await expect(row('WO-6')).toHaveFocus()
    await expect(getComputedStyle(row('WO-6')).outlineStyle).toBe('solid')
    await userEvent.keyboard('k')
    await expect(getComputedStyle(row('WO-4')).outlineStyle).toBe('solid')
  },
}

export const JInAFieldIsALetter: Story = {
  render: () => <Orders />,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Search' })
    await userEvent.click(field)
    await userEvent.keyboard('jk')
    await expect(field).toHaveValue('jk')
    await expect(field).toHaveFocus()
    await expect(document.documentElement).not.toHaveAttribute('data-focus')
  },
}
