import { useState } from 'react'
import { useHotkey } from '../../hooks/useHotkey.js'
import { Stack } from '../../components/primitives/Stack/Stack.jsx'
import { IssueList } from '../../docs/IssueList.jsx'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Dialog } from '../Dialog/Dialog.jsx'
import { Tooltip } from './Tooltip.jsx'

function FilterButton({ keys, ...args }) {
  const [mine, setMine] = useState(false)
  const toggle = () => setMine(value => !value)
  useHotkey(keys?.toLowerCase() || '', toggle, { enabled: !!keys })
  return (
    <Stack align="center">
      <Tooltip {...args} keys={keys}>
        <Button icon="filter" aria-pressed={mine} onClick={toggle}>Assigned to me</Button>
      </Tooltip>
      <IssueList mine={mine} />
    </Stack>
  )
}

export default {
  title: 'Molecules/Overlays/Tooltip',
  id: 'overlays-tooltip',
  component: Tooltip,
  args: { label: 'Filter', keys: 'F', side: 'bottom' },
  argTypes: { side: { control: 'inline-radio', options: ['bottom', 'top', 'right'] } },
  render: args => <FilterButton {...args} />,
  parameters: { docs: { description: { component: 'Waits 0.5s, then neighbours open at once. Hidden after a click until the pointer leaves.' } } },
  decorators: [Story => <div style={{ paddingBlock: 48 }}><Story /></div>],
}

export const Playground = {}

export const Keyboard = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Assigned to me' })
    await userEvent.tab()
    await expect(trigger).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Filter')
    await expect(trigger).toHaveAccessibleDescription('Filter F')
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('tooltip')).toBeNull()
    await expect(trigger).toHaveFocus()
    await userEvent.keyboard('f')
    await waitFor(() => expect(trigger).toHaveAttribute('aria-pressed', 'true'))
    await expect(within(canvasElement).queryByText('Review pricing')).toBeNull()
    await userEvent.click(trigger)
    await expect(trigger).toHaveAttribute('aria-pressed', 'false')
    await expect(within(canvasElement).getByText('Review pricing')).toBeVisible()
  },
}

export const ReturnedFocus = {
  name: 'Focus put back stays quiet, Tab shows it',
  parameters: { controls: { disable: true } },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Assigned to me' })
    await userEvent.tab()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Filter')
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('tooltip')).toBeNull()
    trigger.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await new Promise(ok => setTimeout(ok, 600))
    await expect(screen.queryByRole('tooltip')).toBeNull()
    await userEvent.tab()
    await userEvent.tab({ shift: true })
    await expect(trigger).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Filter')
  },
}

const LINES = Array.from({ length: 40 }, (_, i) => 'Streamed line ' + (i + 1))

export const ScrollElsewhere = {
  name: 'Scroll elsewhere keeps it open',
  parameters: { controls: { disable: true } },
  render: () => (
    <Stack gap={3} style={{ maxWidth: 320 }}>
      <div role="log" aria-label="Answer" tabIndex={0} style={{ height: 120, overflow: 'auto' }}>
        {LINES.map(line => <p key={line}>{line}</p>)}
      </div>
      <div role="region" aria-label="Controls" style={{ height: 60, overflow: 'auto' }}>
        <div style={{ height: 120 }}>
          <Tooltip label="Stop responding"><Button icon="close">Stop</Button></Tooltip>
        </div>
      </div>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const log = c.getByRole('log', { name: 'Answer' })
    await userEvent.tab()
    await userEvent.tab()
    await expect(c.getByRole('button', { name: 'Stop' })).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Stop responding')
    log.scrollTop += 10
    log.dispatchEvent(new Event('scroll'))
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    await expect(screen.getByRole('tooltip')).toHaveTextContent('Stop responding')
    const controls = c.getByRole('region', { name: 'Controls' })
    controls.scrollTop += 10
    controls.dispatchEvent(new Event('scroll'))
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  },
}

const dialogArrived = async name => {
  const dialog = await screen.findByRole('dialog', { name })
  await Promise.all(dialog.closest('.scrim').getAnimations({ subtree: true }).map(a => a.finished))
  return dialog
}

function BehindDialog() {
  const [open, setOpen] = useState(true)
  return (
    <Stack align="center">
      <Tooltip label="Download as PowerPoint">
        <Button icon="filter">Download</Button>
      </Tooltip>
      {open && (
        <Dialog label="Version history" onClose={() => setOpen(false)}>
          <p>Version 2, saved today.</p>
          <Button onClick={() => setOpen(false)}>Keep</Button>
          <Tooltip label="Restore this version"><Button>Restore</Button></Tooltip>
        </Dialog>
      )}
    </Stack>
  )
}

export const EscapeClosesDialogOverTip = {
  name: 'Escape closes a dialog over a showing tip',
  parameters: { controls: { disable: true } },
  render: () => <BehindDialog />,
  play: async ({ canvasElement }) => {
    await dialogArrived('Version history')
    await userEvent.hover(within(canvasElement).getByRole('button', { name: 'Download', hidden: true }))
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent('Download as PowerPoint')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Version history' })).toBeNull())
    await expect(screen.queryByRole('tooltip')).toBeNull()
  },
}

export const EscapeHidesTipInsideDialogFirst = {
  name: 'Escape hides a tip inside a dialog, then closes the dialog',
  parameters: { controls: { disable: true } },
  render: () => <BehindDialog />,
  play: async () => {
    const dialog = await dialogArrived('Version history')
    const restore = within(dialog).getByRole('button', { name: 'Restore' })
    await waitFor(() => expect(dialog).toContainElement(document.activeElement))
    do await userEvent.tab()
    while (document.activeElement !== restore)
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Restore this version')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await expect(screen.getByRole('dialog', { name: 'Version history' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Version history' })).toBeNull())
  },
}

export const EscapeClosesDialogUnderPointerTip = {
  name: 'Escape closes a dialog while the pointer rests on a tip inside it',
  parameters: { controls: { disable: true } },
  render: () => <BehindDialog />,
  play: async () => {
    const dialog = await dialogArrived('Version history')
    await userEvent.hover(within(dialog).getByRole('button', { name: 'Restore' }))
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent('Restore this version')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Version history' })).toBeNull())
    await expect(screen.queryByRole('tooltip')).toBeNull()
  },
}
