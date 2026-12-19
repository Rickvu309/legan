import { expect, waitFor, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Issue header',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const IssueHeaderPhone = { ...page('/team/mkt/issues'), name: 'Issue header, phone base, a team list whose issues show three crumbs' }
export const IssueHeaderPhoneMine = { ...page('/issues'), name: 'Issue header, phone base, my issues whose issues show two crumbs' }

const box = el => el.getBoundingClientRect()
const shownIn = el => !!el && el.checkVisibility() && el.getClientRects().length > 0 && box(el).width > 0
const cut = el => el.scrollWidth > el.clientWidth + 1

const innerRendered = id => waitFor(() => expect(window.__STORYBOOK_ADDONS_CHANNEL__?.last('storyRendered')?.[0], 'the story inside the frame has rendered').toBe(id), { timeout: 8000 })

async function openIn(canvasElement, base, row) {
  const frame = canvasElement.querySelector('iframe')
  const doc = await waitFor(() => {
    const found = frame.contentDocument
    expect(found?.querySelector('.app .panel'), 'the page inside the window').toBeTruthy()
    return found
  }, { timeout: 8000 })
  await innerRendered(base)
  const open = await within(doc.body).findByRole('button', { name: row }, { timeout: 5000 })
  open.click()
  await waitFor(() => expect(doc.querySelector('.iss-page .panel-head .iss-pager [aria-label="Next issue"]'), 'the header has its counter').toBeTruthy(), { timeout: 5000 })
  return doc
}

function checkHeader(doc, { width, items }) {
  const head = doc.querySelector('.iss-page .panel-head')
  const more = head.querySelector('[aria-label="Issue options"]')
  const pager = head.querySelector('.iss-pager')
  const gap = parseFloat(getComputedStyle(head).columnGap) || 0
  const first = [...pager.children].find(shownIn)
  expect(box(first).left - box(more).right, 'Issue options keeps the row gap before the counter').toBeGreaterThanOrEqual(gap - .5)
  for (const label of ['Previous issue', 'Next issue']) {
    const arrow = pager.querySelector('[aria-label="' + label + '"]')
    expect(shownIn(arrow), label + ' is shown').toBe(true)
    expect(box(arrow).right, label + ' stays inside the header').toBeLessThanOrEqual(box(head).right + .5)
  }
  expect(shownIn(pager.querySelector('.iss-pager-at')), 'the "n / m" text shows').toBe(width > 300)
  const all = [...head.querySelectorAll('.crumb-item')]
  expect(all.length, 'crumb items in the markup').toBe(items)
  const shown = all.filter(shownIn)
  let wordBefore = false
  for (const item of shown) {
    const record = !!item.querySelector('.iss-crumb-record')
    if (shownIn(item.querySelector('.sep'))) expect(wordBefore, 'a chevron follows a word: ' + item.textContent).toBe(true)
    const label = item.querySelector('.crumb-label')
    expect(shownIn(label), 'a crumb item is more than its chevron: ' + item.textContent).toBe(true)
    if (record) {
      const id = item.querySelector('.iss-crumb-id')
      expect(shownIn(id) && !cut(id) && box(id).right <= box(label).right + .5, 'the issue id is whole').toBe(true)
    } else {
      for (const part of [label, ...label.querySelectorAll('span')].filter(part => shownIn(part) && box(part).width > 1)) expect(cut(part), 'a crumb is not cut: ' + item.textContent).toBe(false)
      expect(label.textContent.trim().length > 0 && [label, ...label.querySelectorAll('*')].some(el => shownIn(el) && box(el).width >= 10), 'a crumb keeps its name and a mark: ' + item.textContent).toBe(true)
    }
    wordBefore = true
  }
  expect(shown.at(-1)?.querySelector('.iss-crumb-record'), 'the record is the last crumb shown').toBeTruthy()
  expect(head.scrollWidth, 'the header does not overflow').toBeLessThanOrEqual(head.clientWidth)
}

const headerAt = (width, { base, row, items }) => ({
  render: () => <iframe title={'Issue header at ' + width + 'px'} src={'iframe.html?id=' + base + '&viewMode=story'} style={{ display: 'block', width, height: 700, border: 0 }} />,
  name: 'Issue header in a ' + width + 'px window with ' + items + ' crumbs keeps Issue options apart from the counter and leaves no lone chevron',
  play: async ({ canvasElement }) => {
    const doc = await openIn(canvasElement, base, row)
    await waitFor(() => checkHeader(doc, { width, items }), { timeout: 3000 })
    const id = () => doc.querySelector('.iss-crumb-id')?.textContent
    const start = id()
    const arrow = name => doc.querySelector('[aria-label="' + name + '"]')
    const [there, back] = arrow('Next issue').disabled ? ['Previous issue', 'Next issue'] : ['Next issue', 'Previous issue']
    arrow(there).click()
    await waitFor(() => expect(id(), there + ' opens the neighbouring issue').not.toBe(start), { timeout: 3000 })
    await waitFor(() => expect(arrow(back).disabled).toBe(false))
    arrow(back).click()
    await waitFor(() => expect(id(), back + ' comes back').toBe(start), { timeout: 3000 })
    await waitFor(() => checkHeader(doc, { width, items }), { timeout: 3000 })
  },
})

const team = { base: 'pages--issue-header-phone', row: 'Review the launch FAQ', items: 3 }
const mine = { base: 'pages--issue-header-phone-mine', row: 'Follow up on invoice 1042', items: 2 }

export const IssueHeaderAt320Team = headerAt(320, team)
export const IssueHeaderAt320Mine = headerAt(320, mine)
export const IssueHeaderAt390Team = headerAt(390, team)
export const IssueHeaderAt390Mine = headerAt(390, mine)
