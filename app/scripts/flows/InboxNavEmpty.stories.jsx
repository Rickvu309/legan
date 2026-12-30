import { expect, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../src/lib/store.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Inbox and search empty states', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const emptiesIn = async root => {
  const boxes = await waitFor(() => {
    const found = [...root.querySelectorAll('.empty, .empty-inline')]
    expect(found.length).toBeGreaterThan(0)
    return found
  })
  for (const box of boxes) {
    const lines = [...box.querySelectorAll('h2, p')].map(line => line.textContent.trim())
    await expect(lines.length).toBeGreaterThan(0)
    await expect(lines.length).toBeLessThanOrEqual(2)
    for (const line of lines.slice(1)) await expect(line.length).toBeLessThanOrEqual(60)
    await expect(box.querySelectorAll('button, a').length).toBeLessThanOrEqual(1)
  }
  return boxes
}

export const EmptyInboxSaysWhatArrives = {
  ...page('/inbox', { fresh: true }),
  play: async ({ canvasElement }) => {
    const pane = await waitFor(() => { const found = canvasElement.querySelector('.in-detail-empty'); expect(found).not.toBeNull(); return found })
    const [box] = await emptiesIn(pane)
    await expect(box.textContent).toContain('No notifications')
    await expect(box.textContent).not.toMatch(/Legan/)
    await expect(box.textContent).not.toContain('No notification selected')
    await expect(within(box).getByRole('img', { name: 'Empty inbox tray' })).toBeVisible()
    await expect(within(box).queryByRole('button', { name: 'New chat' })).toBeNull()
    const list = canvasElement.querySelector('.in-side')
    await expect([...list.querySelectorAll('.in-list-empty')].filter(e => e.checkVisibility())).toHaveLength(0)
    await expect(list.getBoundingClientRect().width).toBeGreaterThan(200)
    await expect(within(list).getByRole('button', { name: 'Display options' })).toBeVisible()
  },
}

export const KeptNoticesAskToOpenOne = {
  ...page('/inbox'),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getAllByRole('option').length).toBeGreaterThan(0))
    const [box] = await emptiesIn(canvasElement.querySelector('.in-detail-empty'))
    await expect(box.textContent).toContain('No notification selected')
    await expect(box.textContent).not.toContain('Open one to see what happened.')
  },
}

export const UnreadOnlyOffersShowAll = {
  ...page('/inbox', { setup: () => update(s => ({ inbox: s.inbox.map(n => ({ ...n, read: true })), inboxView: { ...s.inboxView, unreadOnly: true } })) }),
  play: async ({ canvasElement }) => {
    const [box] = await emptiesIn(await waitFor(() => { const side = canvasElement.querySelector('.in-side'); expect(side).not.toBeNull(); return side }))
    await userEvent.click(within(box).getByRole('button', { name: 'Show all' }))
    await waitFor(() => expect(within(canvasElement).getAllByRole('option').length).toBeGreaterThan(0))
  },
}

export const SearchEmptyStatesHoldOneLine = {
  ...page('/search?q=zzzzqq'),
  play: async ({ canvasElement }) => { await emptiesIn(canvasElement) },
}

export const NotFoundOffersOneWayOut = {
  ...page('/no-such-page'),
  play: async ({ canvasElement }) => { await emptiesIn(canvasElement) },
}
