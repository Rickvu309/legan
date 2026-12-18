import { expect, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../src/lib/store.js'
import { page } from '../../src/pages/StoryPage.jsx'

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
    const list = await waitFor(() => { const side = canvasElement.querySelector('.in-side'); expect(side).not.toBeNull(); return side })
    const [box] = await emptiesIn(list)
    await expect(box.textContent).toMatch(/Legan/)
    await expect(within(box).getByRole('button', { name: 'New chat' })).toBeVisible()
    const pane = canvasElement.querySelector('.in-detail-empty')
    await expect(pane.querySelector('.empty, .empty-inline, .empty-compact, .empty-art')).toBeNull()
    await expect(pane.textContent).not.toContain('No notification selected')
  },
}

export const KeptNoticesAskToOpenOne = {
  ...page('/inbox'),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getAllByRole('option').length).toBeGreaterThan(0))
    const [box] = await emptiesIn(canvasElement.querySelector('.in-detail-empty'))
    await expect(box.textContent).toContain('No notification selected')
    await expect(box.textContent).toContain('Open one to see what happened.')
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
