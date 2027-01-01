import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.ts'
import { update } from '../../src/lib/store.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Documents', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const headFill = button => button.getElementsByTagName('path')[0]?.getAttribute('fill') ?? null

export const PinFromSearch = {
  ...page('/documents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Documents menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit pins' }))
    for (const name of ['Tax alert brief', 'House style guide']) {
      await userEvent.click(await screen.findByRole('menuitemcheckbox', { name, checked: true }))
    }
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await c.findByRole('button', { name: 'Documents menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit pins' }))
    const search = await screen.findByPlaceholderText('Search documents…')
    await userEvent.type(search, 'Invoice policy')
    await waitFor(() => expect(screen.getByText('No results')).toBeVisible())
    await userEvent.clear(search)
    await userEvent.type(search, 'kickoff')
    await userEvent.keyboard('{Enter}')
    await expect(screen.getByRole('menuitemcheckbox', { name: 'Client kickoff notes' })).toBeChecked()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.getByRole('button', { name: 'Documents menu' })).toHaveFocus())
    c.getAllByRole('link', { name: /Client kickoff notes/ })[0].focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unpin' }))
    await waitFor(() => expect(canvasElement.querySelector('.ws-docs .collapse')).not.toHaveAttribute('data-open'))
  },
}

export const EditAndRestoreLibraryDocument = {
  ...page('/library'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const menu = async (name, action) => {
      const link = await c.findByRole('link', { name })
      link.focus()
      await userEvent.keyboard('{Shift>}{F10}{/Shift}')
      await userEvent.click(await screen.findByRole('menuitem', { name: action }))
    }
    await menu('Client kickoff notes', /^Rename/)
    const field = await screen.findByRole('textbox', { name: 'Document title' })
    await userEvent.clear(field)
    await expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.type(field, 'January kickoff{Enter}')
    await menu('January kickoff', 'Delete')
    await waitFor(() => expect(c.queryByRole('link', { name: 'January kickoff' })).toBeNull())
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await expect(await c.findByRole('link', { name: 'January kickoff' })).toBeVisible()
  },
}

export const WorkspacePinsAreIndependent = {
  ...page('/workspace'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Edit pins' }))
    const menu = within(await screen.findByRole('menu', { name: 'Workspace pins' }))
    await userEvent.click(menu.getByRole('menuitemcheckbox', { name: 'Invoice policy', checked: true }))
    await userEvent.click(menu.getByRole('menuitemcheckbox', { name: 'House style guide', checked: false }))
    await userEvent.keyboard('{Escape}')
    await expect(c.queryByRole('link', { name: /Invoice policy/ })).toBeNull()
    await expect(await c.findByRole('link', { name: /House style guide/ })).toBeVisible()
    navigate('/documents?tab=shared')
    const docs = within(await c.findByRole('table', { name: 'Documents' }))
    await expect(docs.getByRole('link', { name: 'Tax alert brief' })).toBeVisible()
    await expect(docs.queryByRole('link', { name: 'House style guide' })).toBeNull()
    await userEvent.click(c.getByRole('tab', { name: 'Recent' }))
    await expect(c.getAllByRole('link', { name: /Tax alert brief/ })).toHaveLength(2)
  },
}

export const RecoverPrivateDocument = {
  ...page('/documents', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New document' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^New document/ }))
    await userEvent.type(await c.findByRole('textbox', { name: 'Title' }), 'Workshop notes')
    await userEvent.click(c.getAllByRole('link', { name: 'My documents' }).at(-1))
    const row = await c.findByRole('link', { name: 'Workshop notes' })
    row.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await waitFor(() => expect(row).not.toBeInTheDocument())
    await userEvent.click(c.getByRole('button', { name: 'Documents menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'View recently deleted documents' }))
    await userEvent.click(await c.findByRole('button', { name: 'Restore Workshop notes' }))
    const empty = await c.findByText('Private documents you delete stay here for 30 days.')
    await expect(empty).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    await expect(empty).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await c.findByRole('link', { name: 'Workshop notes' }))
    await expect(await c.findByRole('textbox', { name: 'Title' })).toHaveValue('Workshop notes')
  },
}

export const ListKeyboardAndFilters = {
  ...page('/documents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const docs = within(await c.findByRole('table', { name: 'Documents' }))
    await userEvent.keyboard('jjx')
    const picked = docs.getAllByRole('row').filter(row => row.getAttribute('aria-selected') === 'true')
    await expect(picked).toHaveLength(1)
    await expect(picked[0]).toHaveClass('focused')
    await expect(await screen.findByRole('toolbar', { name: 'Bulk actions' })).toHaveTextContent('1 selected')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull())
    await userEvent.keyboard('f')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Team' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Client work' }))
    await userEvent.keyboard('{Escape}{Escape}')
    await expect(await docs.findByRole('link', { name: 'Client onboarding checklist' })).toBeVisible()
    await expect(docs.queryByRole('link', { name: 'House style guide' })).toBeNull()
  },
}

export const ColumnsNameTheirCells = {
  ...page('/documents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = within(await c.findByRole('table', { name: 'Documents' }))
    await expect(list.getByRole('columnheader', { name: /^Location/ })).toBeVisible()
    await expect(list.queryByRole('columnheader', { name: /^Visibility/ })).toBeNull()
    await expect(list.getAllByRole('cell').some(cell => cell.textContent.includes('Tax alert'))).toBe(true)
    navigate('/library')
    const library = within(await c.findByRole('table', { name: 'Library' }))
    await waitFor(() => expect(library.getByRole('columnheader', { name: /^Visibility/ })).toBeVisible())
    await expect(library.queryByRole('columnheader', { name: /^Location/ })).toBeNull()
  },
}

export const PinnedCardsMatchHome = {
  ...page('/documents'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const shape = card => ({ height: Math.round(card.getBoundingClientRect().height), parts: [...card.children].map(part => part.className.split(' ')[0]) })
    const cards = async () => within(await c.findByRole('group', { name: 'Pinned documents' })).getAllByRole('link')
    const drawn = card => waitFor(() => expect(card.querySelector('.doccard-title').checkVisibility({ contentVisibilityAuto: true })).toBe(true))
    const onDocuments = await cards()
    await expect(onDocuments.length).toBeGreaterThan(0)
    const card = onDocuments.find(link => link.textContent.includes('Tax alert brief'))
    await waitFor(() => expect(card.querySelector('.doccard-preview').clientHeight).toBeGreaterThan(0))
    await drawn(card)
    const documentsShape = shape(card)
    for (const link of onDocuments) {
      const summary = link.querySelector('.doccard-preview')
      if (!summary) continue
      const line = parseFloat(getComputedStyle(summary).lineHeight)
      await expect(getComputedStyle(summary).webkitLineClamp).toBe('3')
      await expect(getComputedStyle(summary).maskImage).toBe('none')
      const lines = (summary.clientHeight - parseFloat(getComputedStyle(summary).paddingTop)) / line
      await expect(Math.abs(lines - Math.round(lines))).toBeLessThan(0.05)
      await expect(summary.getBoundingClientRect().bottom).toBeLessThanOrEqual(link.getBoundingClientRect().bottom)
    }
    await expect(documentsShape.height).toBeLessThanOrEqual(160)
    navigate('/workspace')
    await c.findByRole('button', { name: 'Edit pins' })
    const home = (await cards()).find(link => link.textContent.includes('Tax alert brief'))
    await drawn(home)
    await waitFor(() => expect(shape(home)).toEqual(documentsShape))
  },
}

export const EmptyStatesHoldOneLine = {
  ...page('/documents', { fresh: true }),
  play: async ({ canvasElement }) => {
    const check = async route => {
      navigate(route)
      await waitFor(() => expect(canvasElement.querySelector('.empty, .empty-inline')).not.toBeNull())
      for (const empty of canvasElement.querySelectorAll('.empty, .empty-inline')) {
        await expect(empty.querySelectorAll('.btn, button').length, route).toBeLessThanOrEqual(1)
        for (const line of empty.querySelectorAll('.empty-text, .empty-caption')) await expect(line.textContent.length, route + ': ' + line.textContent).toBeLessThan(60)
      }
    }
    for (const route of ['/documents', '/documents?tab=mine', '/documents?tab=shared', '/workspace', '/workspace?tab=documents']) await check(route)
  },
}

export const NoPinsNoCard = {
  ...page('/documents', { setup: () => update(s => ({ documents: s.documents.map(d => ({ ...d, pinned: false })) })) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = await c.findByRole('table', { name: 'Documents' })
    const rowTop = () => list.querySelector('[role=row][data-doc]').getBoundingClientRect().top
    const tabs = c.getByRole('tab', { name: 'Recent' }).getBoundingClientRect().bottom
    await expect(rowTop() - tabs).toBeLessThanOrEqual(120)
    await expect(c.queryByRole('button', { name: 'Choose documents' })).toBeNull()
    const first = list.querySelector('[role=row][data-doc]')
    if (!matchMedia('(hover: none) and (pointer: coarse)').matches) {
      for (const pin of list.querySelectorAll('.wx-pin:not(.is-pinned)')) await expect(getComputedStyle(pin).opacity).toBe('0')
    }
    first.querySelector('.wx-n a').focus()
    const pin = within(first).getByRole('button', { name: 'Pin' })
    await expect(headFill(pin)).toBeNull()
    await waitFor(() => expect(getComputedStyle(pin).opacity).toBe('1'))
    const title = first.querySelector('.wx-n a').getBoundingClientRect()
    await expect(pin.getBoundingClientRect().left - title.right).toBeLessThanOrEqual(9)
    const before = rowTop()
    await userEvent.click(pin)
    const strip = canvasElement.querySelector('.ws-docs .collapse')
    await waitFor(() => expect(strip).toHaveAttribute('data-open'))
    await expect(strip.querySelector('.ws-dgrid')).not.toBeNull()
    await waitFor(() => expect(Math.abs(strip.getBoundingClientRect().height - strip.firstElementChild.scrollHeight)).toBeLessThanOrEqual(1))
    await expect(rowTop() - before).toBeLessThanOrEqual(strip.getBoundingClientRect().height + 1)
    await userEvent.unhover(first)
    const unpin = within(first).getByRole('button', { name: 'Unpin' })
    await expect(unpin).toHaveClass('is-pinned')
    await expect(headFill(unpin)).toBe('currentColor')
    await waitFor(() => expect(getComputedStyle(unpin).opacity).toBe('1'))
    await userEvent.click(unpin)
    await waitFor(() => expect(strip).not.toHaveAttribute('data-open'))
    await waitFor(() => expect(Math.abs(rowTop() - before)).toBeLessThanOrEqual(1))
    await userEvent.click(c.getByRole('button', { name: 'Documents menu' }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Edit pins' })).toBeVisible())
  },
}

export const OnePinnedRow = {
  ...page('/documents', { setup: () => update(s => ({ documents: s.documents.map((d, i) => ({ ...d, pinned: i === 0 })) })) }),
}
