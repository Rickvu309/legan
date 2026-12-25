import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { addServerDocuments } from '../workspace/documents/storySetups.ts'
import { icons } from '../../design-system/index.ts'

const meta = {
  title: 'Pages/Issue document marks',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const drawing = (el: Element) => el.getElementsByTagName('svg')[0]!.innerHTML
const registered = (name: keyof typeof icons) => {
  const box = document.createElement('div')
  box.innerHTML = icons[name] ?? '<svg></svg>'
  return (box.firstChild as Element).innerHTML
}
const REPORT = 'Land rights memo'
const DECK = 'Land review deck'
const GONE = 'Old launch notes'

export const IssueDocumentMarksLinks: Story = {
  ...page('/issue/ADV-1', { setup: () => {
    addServerDocuments()
    update(s => ({ issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, links: [REPORT, DECK, GONE] } : i) }))
    return '/issue/ADV-1'
  } }),
  name: 'Issue document marks, linked documents wear their kind',
  play: async ({ canvasElement }) => {
    const c = within(await waitFor(() => {
      const links = canvasElement.querySelector<HTMLElement>('.iss-links')
      expect(links, 'the work item shows its links').toBeTruthy()
      return links!
    }))
    await expect(drawing(await c.findByRole('link', { name: REPORT }))).toBe(registered('docRow'))
    await expect(drawing(c.getByRole('link', { name: DECK }))).toBe(registered('deck'))
    await expect(drawing(c.getByText('A document you can’t open').closest('.chip')!)).toBe(registered('docLink'))
  },
}

async function compose(canvasElement: HTMLElement) {
  await within(canvasElement).findByRole('tab', { name: 'All issues' })
  await userEvent.keyboard('c')
  return within(await screen.findByRole('dialog', { name: 'New issue' }))
}

type Dialog = Awaited<ReturnType<typeof compose>>

const chipOf = (dialog: Dialog, label: string) => dialog.getByRole('button', { name: 'Remove ' + label }).closest('.ni-file')!
const row = (label: string) => screen.findByRole('menuitemcheckbox', { name: label })

async function marksBothThenPicks(dialog: Dialog, open: () => Promise<void>) {
  await open()
  await expect(drawing(await row(REPORT))).toBe(registered('docRow'))
  await expect(drawing(await row(DECK))).toBe(registered('deck'))
  await userEvent.click(await row(REPORT))
  await open()
  await userEvent.click(await row(DECK))
  await expect(drawing(chipOf(dialog, REPORT))).toBe(registered('docRow'))
  await expect(drawing(chipOf(dialog, DECK))).toBe(registered('deck'))
}

export const IssueDocumentMarksNewLinks: Story = {
  ...page('/team/mkt/issues', { setup: addServerDocuments }),
  name: 'Issue document marks, a new issue links documents by kind',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await marksBothThenPicks(dialog, async () => {
      await userEvent.click(dialog.getByRole('button', { name: 'More actions' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: /Add link/ }))
    })
  },
}

export const IssueDocumentMarksNewContext: Story = {
  ...page('/team/mkt/issues', { setup: addServerDocuments }),
  name: 'Issue document marks, Code context lists documents by kind',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.click(dialog.getByRole('tab', { name: 'Code' }))
    await marksBothThenPicks(dialog, async () => {
      await userEvent.click(await dialog.findByRole('button', { name: 'Add' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: /Context/ }))
    })
  },
}
