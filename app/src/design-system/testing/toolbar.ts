import { expect, waitFor, within } from 'storybook/test'

const shown = (el: HTMLElement) => !el.hidden && el.getBoundingClientRect().width > 0

const reach = (el: Element) => {
  const own = el.getBoundingClientRect()
  return [...el.querySelectorAll('.icon-btn-count, button')].map(badge => badge.getBoundingClientRect()).reduce((box, r) => ({
    left: Math.min(box.left, r.left), right: Math.max(box.right, r.right), top: Math.min(box.top, r.top), bottom: Math.max(box.bottom, r.bottom),
  }), { left: own.left, right: own.right, top: own.top, bottom: own.bottom })
}

const named = (el: Element) => el.getAttribute('aria-label') || el.textContent.trim() || el.className

const boxes = (el: HTMLElement): HTMLElement[] => getComputedStyle(el).display === 'contents' ? [...el.children as HTMLCollectionOf<HTMLElement>].flatMap(boxes) : [el]

export const toolbarItems = (bar: Element): HTMLElement[] => [...bar.children as HTMLCollectionOf<HTMLElement>].flatMap(boxes).filter(shown)
  .flatMap(el => el.matches('.collection-tools') ? [...el.children as HTMLCollectionOf<HTMLElement>].flatMap(boxes).filter(shown) : [el])

export async function expectRoomyToolbar(bar: HTMLElement, apart = 4): Promise<void> {
  const items = toolbarItems(bar)
  const edge = bar.getBoundingClientRect()
  const middle = (el: Element) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 }
  for (const item of items) await expect(Math.abs(middle(item) - middle(items[0]!)), named(item) + ' sits on the one toolbar row').toBeLessThanOrEqual(2)
  await expect(bar.scrollWidth, 'the toolbar does not scroll sideways').toBeLessThanOrEqual(bar.clientWidth)
  const boxes = items.map(item => ({ item, box: reach(item) })).sort((a, b) => a.box.left - b.box.left)
  for (const { item, box } of boxes) {
    await expect(box.left, named(item) + ' starts inside the toolbar').toBeGreaterThanOrEqual(edge.left)
    await expect(box.right, named(item) + ' ends inside the toolbar').toBeLessThanOrEqual(edge.right)
  }
  for (let i = 1; i < boxes.length; i++) {
    await expect(boxes[i]!.box.left - boxes[i - 1]!.box.right, `${named(boxes[i - 1]!.item)} and ${named(boxes[i]!.item)} keep ${apart}px apart, badges included`).toBeGreaterThanOrEqual(apart)
  }
}

export async function narrowToolbar(canvasElement: HTMLElement, width: number): Promise<{ bar: HTMLElement, panel: HTMLElement }> {
  const bar = await waitFor(() => {
    const found = canvasElement.querySelector<HTMLElement>('.collection .panel-tools')
    expect(found?.querySelector(':scope > [role=tablist], :scope > .collection-pick'), 'the list toolbar has its tabs or picker').toBeTruthy()
    return found!
  })
  const panel = bar.closest<HTMLElement>('.panel')!
  const tablist = bar.querySelector<HTMLElement>(':scope > [role=tablist]')
  let picker: string | null = null
  if (tablist) {
    const tabs = within(tablist).getAllByRole('tab')
    const selected = tabs.find(t => t.getAttribute('aria-selected') === 'true')!
    const look = (t: Element) => getComputedStyle(t).backgroundColor
    await expect(tabs.filter(t => look(t) === look(selected)), 'only the selected tab looks selected').toEqual([selected])
    picker = `${tablist.getAttribute('aria-label')}: ${selected.textContent.trim()}`
  }
  const rail = Object.assign(document.createElement('div'), { style: 'width: var(--rail-width)' })
  document.body.append(rail)
  const room = width - rail.getBoundingClientRect().width
  rail.remove()
  Object.assign(panel.style, { flex: 'none', width: room + 'px' })
  await waitFor(() => expect(panel.getBoundingClientRect().width).toBe(room))
  if (picker) await waitFor(() => expect(within(bar).getByRole('button', { name: picker })).toBeVisible())
  await waitFor(() => expect(bar.querySelector(':scope > .collection-pick'), 'the tabs fold into a picker').toBeTruthy())
  await expect(within(bar).queryByRole('tablist')).toBeNull()
  await expectRoomyToolbar(bar)
  return { bar, panel }
}
