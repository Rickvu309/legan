import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { useState, type MouseEvent } from 'react'
import { FormDialog, Field, Input } from '../../index.ts'
import { expect, waitFor, fn, screen, userEvent, within } from 'storybook/test'
import { Row, type RowProps } from './Row.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { IssueRow } from '../IssueRow/IssueRow.tsx'
import { GroupHead } from '../List/GroupHead.tsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'

interface RowStoryArgs extends RowProps {
  title: string
  onOpen: (event: MouseEvent<HTMLElement>) => void
  onSelect: (selected: boolean, event: MouseEvent<HTMLButtonElement>) => void
}

const meta = {
  title: 'Molecules/Layout/Row',
  component: Row,
  parameters: { docs: { description: { component: 'A single list item with independent selection and opening. Supply a title, an optional link or action, and slots for metadata.' } } },
  args: { title: 'Tax alert brief', selected: false, onSelect: fn(), onOpen: fn() },
  argTypes: {
    leading: { control: false, description: 'Identifier, glyph or priority before the flexible title.' },
    trailing: { control: false, description: 'Non-shrinking metadata and secondary actions.' },
    selected: { control: 'boolean', description: 'Selection belongs to the list. Opening an item does not change it.' },
    depth: { control: { type: 'range', min: 0, max: 4 }, description: 'Each level adds one indent and a connector.' },
    onSelect: { description: 'Receives (selected, event), including Shift for range selection.' },
    onOpen: { description: 'Receives the activation event. Use href instead for a native link.' },
  },
  decorators: [Story => <div style={{ width: 'min(560px, 100%)' }}><Story /></div>],
  render: function Example(args) {
    const [, updateArgs] = useArgs<RowStoryArgs>()
    return <EditableRow args={args} updateArgs={updateArgs} />
  },
} satisfies Meta<RowStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

interface EditableRowProps {
  args: RowStoryArgs
  updateArgs: (next: Partial<RowStoryArgs>) => void
}

function EditableRow({ args, updateArgs }: EditableRowProps) {
  const [title, edit] = useState<string | null>(null)
  const close = () => edit(null)
  return <>
    <Row {...args} leading={<Icon name="docRow" />}
      onOpen={event => { args.onOpen(event); edit(args.title) }}
      onSelect={(next, event) => { updateArgs({ selected: next }); args.onSelect(next, event) }} />
    {title !== null && (
      <FormDialog title="Rename document" submitLabel="Save" width={420} onClose={close}
        disabled={!title.trim()} onSubmit={() => { updateArgs({ title: title.trim() }); close() }}>
        <Field label="Title" required>
          <Input autoFocus value={title} onChange={e => edit(e.target.value)} />
        </Field>
      </FormDialog>
    )}
  </>
}

export const Playground: Story = {}
export const Selected: Story = { args: { selected: true } }
export const Focused: Story = { args: { focused: true } }
export const SelectedBlock: Story = {
  render: () => (
    <div role="list" aria-label="Documents">
      <Row role="listitem" title="Tax alert brief" selected onSelect={() => {}} leading={<Icon name="docRow" />} />
      <Row role="listitem" title="Pricing FAQ" selected focused onSelect={() => {}} leading={<Icon name="docRow" />} />
      <Row role="listitem" title="Webinar outline" onSelect={() => {}} leading={<Icon name="docRow" />} />
    </div>
  ),
}
export const Nested: Story = { args: { depth: 1, last: true } }
export const Link: Story = { render: () => <Row href="./iframe.html?id=pages--my-issues&viewMode=story" title="Open issues" trailing={<Icon name="arrowRight" />} /> }
export const KeyboardSelection: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const checkbox = c.getByRole('checkbox', { name: 'Select Tax alert brief' })
    checkbox.focus()
    await userEvent.keyboard(' ')
    await waitFor(() => expect(checkbox).toBeChecked())
    await expect(args.onOpen).not.toHaveBeenCalled()
    await userEvent.tab()
    await expect(c.getByRole('button', { name: 'Tax alert brief' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(args.onOpen).toHaveBeenCalledTimes(1)
    const field = await screen.findByRole('textbox', { name: 'Title' })
    await userEvent.clear(field)
    await expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.type(field, 'Pricing FAQ{Enter}')
    await waitFor(() => expect(c.getByRole('checkbox', { name: 'Select Pricing FAQ' })).toBeChecked())
    await expect(c.getByRole('button', { name: 'Pricing FAQ' })).toBeInTheDocument()
  },
}

const LONG = 'Tổng hợp ý kiến của kế toán trưởng về việc nhắc hạn nộp hồ sơ quyết toán thuế thu nhập doanh nghiệp trước ngày 31 tháng 3'
const SHORT = 'Pricing FAQ'

export const CutTitle: Story = {
  render: () => <>{[SHORT, LONG].map(title => <Row key={title} href="./iframe.html?id=pages--my-issues&viewMode=story" title={title} />)}</>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const [short, long] = [c.getByRole('link', { name: SHORT }), c.getByRole('link', { name: LONG })]
    await userEvent.hover(long)
    await expect(await screen.findByRole('tooltip')).toHaveTextContent(LONG)
    await userEvent.unhover(long)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await userEvent.tab()
    await expect(short).toHaveFocus()
    await expect(screen.queryByRole('tooltip')).toBeNull()
    await userEvent.tab()
    await expect(long).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent(LONG)
    await userEvent.tab()
    await expect(canvasElement.contains(document.activeElement), 'each row is one stop').toBe(false)
  },
}

const tipOver = async (el: Element, text: string, pointer: Pick<typeof userEvent, 'hover'> = userEvent) => {
  await pointer.hover(el)
  await waitFor(() => expect(screen.getAllByRole('tooltip').map(tip => tip.textContent)).toEqual([text]), { timeout: 3000 })
}
const tipGone = async (el: Element) => {
  await userEvent.unhover(el)
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
}

export const CutTitleOfSeveralParts: Story = {
  name: 'A cut title of several parts shows its whole text in one tooltip',
  render: () => (
    <div style={{ width: 320, maxWidth: '100%' }}>
      <Row data-testid="row" onOpen={fn()} title={<>{LONG} <small>WO-7</small><span className="sr-only">, Needs you</span></>} />
      <Row data-testid="part" onOpen={fn()} title={<><span style={{ display: 'inline-block', width: 80, overflow: 'var(--shorten)', textOverflow: 'ellipsis', verticalAlign: 'bottom' }}>Pricing FAQ for partners</span><small>WO-8</small></>} />
      <Row data-testid="own" onOpen={fn()} titleTooltip={() => 'Quyết toán thuế'} title={<>{LONG} <small>WO-9</small></>} />
      <IssueRow data-testid="issue" id="ADV-97" title={<>Answer <b>the client</b></>} parentTitle={LONG} onOpen={fn()} />
      <div data-testid="group"><GroupHead label={<><Icon name="project" />{LONG} <b>2026</b></>} onToggle={fn()} /></div>
      <div style={{ width: 'max-content' }}><Row data-testid="fits" onOpen={fn()} title={<><b>Pricing</b> FAQ<span className="sr-only">, Needs you</span></>} /></div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const c = within(canvasElement)
    const titleIn = (row: string) => within(c.getByTestId(row)).getByRole('button')
    for (const [row, text] of [
      ['row', LONG + ' WO-7'], ['part', 'Pricing FAQ for partners WO-8'], ['own', 'Quyết toán thuế'], ['issue', 'Answer the client › ' + LONG], ['group', LONG + ' 2026'],
    ] as const) {
      await tipOver(titleIn(row), text)
      await tipGone(titleIn(row))
    }
    await userEvent.hover(titleIn('fits'))
    await new Promise(done => setTimeout(done, 900))
    await expect(screen.queryByRole('tooltip'), 'a title that fits shows no tooltip').toBeNull()
  },
}

export const CutTitleBesideAnotherTooltip: Story = {
  name: 'A part of a cut title that has its own tooltip shows only that one',
  render: () => <div style={{ width: 320, maxWidth: '100%' }}><Row title={<><Tooltip label="Overdue"><b data-testid="mark">Late</b></Tooltip> {LONG}</>} onOpen={fn()} /></div>,
  play: async ({ canvasElement }) => {
    const mark = within(canvasElement).getByTestId('mark')
    const title = within(canvasElement).getByRole('button')
    const pointer = userEvent.setup()
    await tipOver(mark, 'Overdue', pointer)
    await new Promise(done => setTimeout(done, 700))
    await expect(screen.getAllByRole('tooltip').map(tip => tip.textContent)).toEqual(['Overdue'])
    await tipOver(title, 'Late ' + LONG, pointer)
    await tipOver(mark, 'Overdue', pointer)
    await tipGone(mark)
  },
}
