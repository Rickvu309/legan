import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type MouseEvent } from 'react'
import { useArgs } from 'storybook/preview-api'
import { Dialog, Stack, Text } from '../../index.ts'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { DocumentCard, DocumentCardGrid, type DocumentCardBadge, type DocumentCardProps } from './DocumentCard.tsx'

interface DocumentCardStoryArgs extends Omit<DocumentCardProps, 'onClick'> {
  onClick?: ((value: string | MouseEvent<HTMLElement>) => void) | undefined
}

interface Pin {
  id: string
  title: string
  subtitle: string
  badge?: string | DocumentCardBadge
  text: string
}

const meta = {
  title: 'Molecules/Layout/Document card',
  id: 'layout-documentcard',
  component: DocumentCard,
  subcomponents: { DocumentCardGrid },
  args: { title: 'Pricing notes', subtitle: 'Updated 2 days ago', icon: 'file', badge: '', preview: '', selected: false, onClick: fn() },
  argTypes: {
    title: { control: 'text' },
    subtitle: { control: 'text', description: 'Caption under the title, usually when it was updated' },
    icon: { control: 'select', options: ['file', 'documents', 'draftDoc', 'docRow', 'docLink'], description: 'Document icon' },
    iconNode: { table: { disable: true } },
    badge: { control: 'text', description: 'Visibility or team: a string or { label, icon }' },
    preview: { control: 'text', description: 'First lines of the document, faded at the bottom' },
    lines: { control: 'number', table: { type: { summary: 'number' } }, description: 'Clamp the preview to this many lines, ending in an ellipsis, instead of fading it' },
    selected: { control: 'boolean' },
    href: { control: 'text', description: 'Renders a link' },
    onClick: { table: { disable: true } },
    className: { table: { disable: true } },
  },
} satisfies Meta<DocumentCardStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  render: function Selectable(args) {
    const [, update] = useArgs<DocumentCardStoryArgs>()
    return <DocumentCard {...args} onClick={args.href ? undefined : event => {
      update({ selected: !args.selected })
      args.onClick?.(event)
    }} />
  },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement).getByRole('button', { name: /Pricing notes/ })
    await userEvent.click(card)
    await waitFor(() => expect(card).toHaveAttribute('aria-pressed', 'true'))
    await userEvent.keyboard(' ')
    await waitFor(() => expect(card).toHaveAttribute('aria-pressed', 'false'))
  },
}

const PINS: Pin[] = [
  { id: 'pricing', title: 'Pricing notes', subtitle: 'Updated 2 days ago',
    text: 'Keep current rates for annual subscribers until their next renewal.' },
  { id: 'weekly', title: 'Weekly review', subtitle: 'Created Dec 2', badge: { label: 'Advisory', icon: 'projects' },
    text: 'Review open campaigns on Monday. Bring delivery rates and three examples of customer replies.' },
  { id: 'q1', title: 'Tax alert brief', subtitle: 'Updated 1 hour ago', badge: { label: 'Workspace', icon: 'teams' },
    text: 'Send the new pricing page to 248 customers on Jan 15. Lan will review the final email.' },
  { id: 'onboarding', title: 'Onboarding checklist', subtitle: 'Updated 3 weeks ago', badge: 'Private',
    text: 'Invite new members to Advisory. Share the editorial calendar and schedule their first review.' },
]

export const PinnedGrid: Story = {
  parameters: { layout: 'padded' },
  render: function Pins() {
    const [doc, open] = useState<Omit<Pin, 'id'> | null>(null)
    return (
      <DocumentCardGrid>
        {PINS.map(({ id, text, ...card }) => (
          <DocumentCard key={id} {...card} preview={text} aria-haspopup="dialog"
            onClick={() => open({ ...card, text })} />
        ))}
        {doc && (
          <Dialog title={doc.title} onClose={() => open(null)}>
            <div className="dialog-body"><Text as="p" variant="reading">{doc.text}</Text></div>
          </Dialog>
        )}
      </DocumentCardGrid>
    )
  },
  play: async ({ canvasElement }) => {
    const doc = within(canvasElement).getByRole('button', { name: /Tax alert brief/ })
    await userEvent.click(doc)
    await expect(await screen.findByRole('dialog', { name: 'Tax alert brief' })).toHaveTextContent('248 customers')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(doc).toHaveFocus())
  },
}

export const Interactive: Story = {
  parameters: { layout: 'padded' },
  render: function Selection({ onClick }) {
    const [selected, select] = useState<string[]>([])
    const toggle = (id: string) => {
      select(ids => ids.includes(id) ? ids.filter(key => key !== id) : [...ids, id])
      onClick?.(id)
    }
    return (
      <Stack gap={3}>
        <DocumentCardGrid>
          {PINS.map(({ id, text, ...card }) => (
            <DocumentCard key={id} {...card} preview={text} selected={selected.includes(id)} onClick={() => toggle(id)} />
          ))}
        </DocumentCardGrid>
        <Text tone="muted" size="xs" role="status">{selected.length} selected</Text>
      </Stack>
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const card = c.getByRole('button', { name: /Tax alert brief/ })
    await userEvent.click(card)
    await expect(args.onClick).toHaveBeenCalledWith('q1')
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(c.getByRole('button', { name: /Pricing notes/ }))
    await expect(c.getByRole('status')).toHaveTextContent('2 selected')
    await userEvent.click(card)
    await expect(card).toHaveAttribute('aria-pressed', 'false')
    await expect(c.getByRole('status')).toHaveTextContent('1 selected')
  },
}

const LONG_PREVIEW = 'Tax alert plan. We send the launch email on Jan 15 to the 248 active recipients, then follow with a webinar a week later. Pricing stays the same for current customers until the renewal date. Support gets the FAQ two days before the send, and sales gets the one-page summary on the same day.'
const previewOf = (card: HTMLElement) => card.getElementsByClassName('doccard-preview')[0] as HTMLElement
const badges = (card: HTMLElement) => card.getElementsByClassName('doccard-badge').length
const lineHeight = (el: Element) => parseFloat(getComputedStyle(el).lineHeight)

export const ClampedPreview: Story = {
  args: { preview: LONG_PREVIEW, lines: 3, href: '#pricing', onClick: undefined },
  render: args => <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}><DocumentCard {...args} style={{ height: 'auto' }} /><DocumentCard {...args} lines={undefined} /></div>,
  play: async ({ canvasElement }) => {
    const [clamped, faded] = within(canvasElement).getAllByRole('link')
    const short = previewOf(clamped!)
    await expect(short.classList.contains('text-fade-block')).toBe(false)
    await expect(getComputedStyle(short).animationName).toBe('none')
    await expect(getComputedStyle(short).webkitLineClamp).toBe('3')
    await expect(short.offsetHeight - parseFloat(getComputedStyle(short).paddingTop)).toBeLessThanOrEqual(Math.ceil(lineHeight(short) * 3) + 1)
    await expect(short.scrollHeight).toBeGreaterThan(short.clientHeight)
    await expect(previewOf(faded!).classList.contains('text-fade-block')).toBe(true)
    await expect(badges(clamped!)).toBe(0)
  },
}
