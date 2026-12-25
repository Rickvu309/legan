import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getRoute, navigate } from '../../lib/router.ts'
import { getState, update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import type { Doc } from '../../../../shared/index.ts'

const meta = {
  title: 'Pages/Issue links',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LINKED = 'Tax alert brief'
const OUT_OF_REACH = 'A document you can’t open'

const linksOf = async (canvasElement: HTMLElement) => {
  await within(canvasElement).findByRole('button', { name: 'Issue options' })
  return waitFor(() => {
    const found = canvasElement.querySelector<HTMLElement>('.iss-links')
    expect(found, 'the work item shows its links').toBeTruthy()
    return found!
  })
}
const issueMenu = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Issue options' }))
  return within(await screen.findByRole('menu'))
}
const onDocument = async (id: string) => {
  await waitFor(() => expect(getRoute().path).toBe('/document/' + id))
  await expect(screen.queryByRole('dialog'), 'no made-up page opens').toBeNull()
}

export const IssueLinkOpensDocument: Story = {
  ...page('/issue/ADV-1'),
  name: 'A document linked to a work item opens the document',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(await linksOf(canvasElement)).getByText(LINKED))
    await onDocument('q1-brief')
  },
}

export const IssueMenuOpensBrief: Story = {
  ...page('/issue/ADV-1'),
  name: 'Open brief in the menu of a work item opens the document',
  play: async ({ canvasElement }) => {
    await userEvent.click((await issueMenu(canvasElement)).getByRole('menuitem', { name: 'Open brief' }))
    await onDocument('q1-brief')
  },
}

const saysOutOfReach = async (canvasElement: HTMLElement) => {
  const links = await linksOf(canvasElement)
  await expect(links).toHaveTextContent(OUT_OF_REACH)
  await expect(links, 'the title stays private').not.toHaveTextContent(LINKED)
  await expect(links.querySelectorAll('button, a'), 'nothing to press').toHaveLength(0)
  await expect((await issueMenu(canvasElement)).queryByRole('menuitem', { name: 'Open brief' })).toBeNull()
}

export const IssueLinkDeleted: Story = {
  ...page('/issue/ADV-1', { setup: () => update(s => ({ documents: s.documents.filter(d => d.title !== LINKED) })) }),
  name: 'A link to a deleted document says so and cannot be pressed',
  play: ({ canvasElement }) => saysOutOfReach(canvasElement),
}

const hidden = (doc: Doc): Doc => ({ ...doc, owner: 'ln', visibility: 'Only you', draft: true, access: [] })

export const IssueLinkPrivate: Story = {
  ...page('/issue/ADV-1', { setup: () => update(s => ({ documents: s.documents.map(d => d.title === LINKED ? hidden(d) : d) })) }),
  name: 'A link to a document this person may not open says so and cannot be pressed',
  play: ({ canvasElement }) => saysOutOfReach(canvasElement),
}

const sameTitle = () => update(s => {
  const brief = s.documents.find(d => d.title === LINKED)!
  return { documents: [
    { ...brief, id: 'brief-older', touched: 1000 },
    { ...hidden(brief), id: 'brief-private', touched: 3000 },
    { ...brief, id: 'brief-newer', touched: 2000 },
    ...s.documents.filter(d => d !== brief),
  ] }
})

export const IssueLinkSameTitle: Story = {
  ...page('/issue/ADV-1', { setup: sameTitle }),
  name: 'With several documents of one title, a link opens the newest one this person may open',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(await linksOf(canvasElement)).getByText(LINKED))
    await onDocument('brief-newer')
  },
}

export const IssueLinkRenamed: Story = {
  ...page('/team/mkt/issues'),
  name: 'A document linked in New issue keeps its link after it is renamed',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('tab', { name: 'All issues' })
    await userEvent.keyboard('c')
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await waitFor(() => expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveFocus())
    await userEvent.keyboard('Check the figures{Control>}{Alt>}l{/Alt}{/Control}')
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: LINKED }))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Remove ' + LINKED })).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    const id = (await screen.findByText(/^[A-Z]+-\d+ created$/)).textContent.split(' ')[0]!
    update(s => ({ documents: s.documents.map(d => d.id === 'q1-brief' ? { ...d, title: 'Client alert, final' } : d) }))
    navigate('/issue/' + id)
    await userEvent.click(within(await linksOf(canvasElement)).getByText('Client alert, final'))
    await onDocument('q1-brief')
  },
}

export const IssueLinkWaits: Story = {
  ...page('/issue/ADV-1', { setup: () => update(s => ({ remote: { status: 'connecting' }, documents: s.documents.filter(d => d.title !== LINKED) })) }),
  name: 'Until the server has answered, a link does not say that its document cannot be opened',
  play: async ({ canvasElement }) => {
    const links = await linksOf(canvasElement)
    await expect(links).toHaveTextContent('A linked document')
    await expect(links).not.toHaveTextContent(OUT_OF_REACH)
    update({ remote: { status: 'live' } })
    await waitFor(() => expect(links).toHaveTextContent(OUT_OF_REACH))
  },
}

export const IssueAttachedFileIsNoLink: Story = {
  ...page('/issue/ADV-1'),
  name: 'A file attached to a work item is listed with the files, not with the linked documents',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.upload(await c.findByLabelText('Attach files to the description'), new File(['Notes'], 'review-notes.pdf', { type: 'application/pdf' }))
    await expect(await within(await c.findByRole('list', { name: 'Files' })).findByText('review-notes.pdf')).toBeVisible()
    await expect(getState().issues.find(i => i.id === 'ADV-1')!.links).toEqual([LINKED])
  },
}

const titled = (title: string) => () => update(s => ({ issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, title } : i) }))

const copiedBranch = async (canvasElement: HTMLElement) => {
  const own = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  let copied = ''
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied = text } }, configurable: true })
  try {
    await userEvent.click((await issueMenu(canvasElement)).getByRole('menuitem', { name: /^Copy/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Copy git branch name/ }))
    await waitFor(() => expect(copied).not.toBe(''))
  } finally {
    if (own) Object.defineProperty(navigator, 'clipboard', own)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
  return copied
}

export const IssueWorstBranch: Story = {
  ...page('/issue/ADV-1', { setup: titled('Đề nghị phê duyệt hồ sơ') }),
  name: 'The git branch name of a Vietnamese title keeps every word',
  play: async ({ canvasElement }) => { await expect(await copiedBranch(canvasElement)).toBe('tuan/adv-1-de-nghi-phe-duyet-ho-so') },
}

export const IssueBranchWithoutLatin: Story = {
  ...page('/issue/ADV-1', { setup: titled('年度報告') }),
  name: 'The git branch name of a title with no Latin letters ends after the issue number',
  play: async ({ canvasElement }) => { await expect(await copiedBranch(canvasElement)).toBe('tuan/adv-1') },
}
