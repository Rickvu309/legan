import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.jsx'
import { update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Issue header',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const IssueHeaderPhone: Story = { ...page('/team/mkt/issues'), name: 'Issue header, phone base, a team list whose issues show three crumbs' }
export const IssueHeaderPhoneMine: Story = { ...page('/issues'), name: 'Issue header, phone base, my issues whose issues show two crumbs' }
export const IssueHeaderPhoneDirect: Story = { ...page('/issue/MKT-82'), name: 'Issue header, phone base, an issue opened on its own with its team and its id' }
const LONG_TEAM = 'Phòng Kinh doanh và Chăm sóc khách hàng'
const longTeam = () => update(s => ({ teams: s.teams.map(t => t.id === 'mkt' ? { ...t, name: LONG_TEAM } : t) }))
export const IssueHeaderPhoneDirectLong: Story = { ...page('/issue/MKT-82', { setup: longTeam }), name: 'Issue header, phone base, an issue opened on its own whose team has a long name' }

const box = (el: Element) => el.getBoundingClientRect()
const shownIn = (el: Element | null | undefined): boolean => !!el && el.checkVisibility() && el.getClientRects().length > 0 && box(el).width > 0
const cut = (el: Element) => el.scrollWidth > el.clientWidth + 1

async function openIn(canvasElement: HTMLElement, base: string, row: string): Promise<Document> {
  const { doc } = await frameReady(canvasElement, base, (found: Document) => found.querySelector('.app .panel'))
  const open = await within(doc.body).findByRole('button', { name: row }, { timeout: 5000 })
  open.click()
  await waitFor(() => expect(doc.querySelector('.iss-page .panel-head .iss-pager [aria-label="Next issue"]'), 'the header has its counter').toBeTruthy(), { timeout: 5000 })
  return doc
}

function checkHeader(doc: Document, { width, items }: { width: number; items: number }) {
  const head = doc.querySelector('.iss-page .panel-head')!
  const more = head.querySelector('[aria-label="Issue options"]')!
  const pager = head.querySelector('.iss-pager')!
  const gap = parseFloat(getComputedStyle(head).columnGap) || 0
  const first = [...pager.children].find(shownIn)
  expect(box(first!).left - box(more).right, 'Issue options keeps the row gap before the counter').toBeGreaterThanOrEqual(gap - .5)
  for (const label of ['Previous issue', 'Next issue']) {
    const arrow = pager.querySelector('[aria-label="' + label + '"]')
    expect(shownIn(arrow), label + ' is shown').toBe(true)
    expect(box(arrow!).right, label + ' stays inside the header').toBeLessThanOrEqual(box(head).right + .5)
  }
  expect(shownIn(pager.querySelector('.iss-pager-at')), 'the "n / m" text shows').toBe(width > 300)
  const all = [...head.querySelectorAll('.crumb-item')]
  expect(all.length, 'crumb items in the markup').toBe(items)
  const shown = all.filter(shownIn)
  let wordBefore = false
  for (const item of shown) {
    const record = !!item.querySelector('.iss-crumb-record')
    if (shownIn(item.querySelector('.sep'))) expect(wordBefore, 'a chevron follows a word: ' + item.textContent).toBe(true)
    const label = item.querySelector('.crumb-label')!
    expect(shownIn(label), 'a crumb item is more than its chevron: ' + item.textContent).toBe(true)
    if (record) {
      const id = item.querySelector('.iss-crumb-id')
      expect(shownIn(id) && !cut(id!) && box(id!).right <= box(label).right + .5, 'the issue id is whole').toBe(true)
    } else {
      for (const part of [label, ...label.querySelectorAll('span')].filter(part => shownIn(part) && box(part).width > 1)) expect(cut(part), 'a crumb is not cut: ' + item.textContent).toBe(false)
      expect(label.textContent.trim().length > 0 && [label, ...label.querySelectorAll('*')].some(el => shownIn(el) && box(el).width >= 10), 'a crumb keeps its name and a mark: ' + item.textContent).toBe(true)
    }
    wordBefore = true
  }
  expect(shown.at(-1)?.querySelector('.iss-crumb-record'), 'the record is the last crumb shown').toBeTruthy()
  expect(head.scrollWidth, 'the header does not overflow').toBeLessThanOrEqual(head.clientWidth)
}

const headerAt = (width: number, { base, row, items }: { base: string; row: string; items: number }): Story => ({
  ...inFrame(base, width, 'Issue header at ' + width + 'px'),
  name: 'Issue header in a ' + width + 'px window with ' + items + ' crumbs keeps Issue options apart from the counter and leaves no lone chevron',
  play: async ({ canvasElement }) => {
    const doc = await openIn(canvasElement, base, row)
    await waitFor(() => checkHeader(doc, { width, items }), { timeout: 3000 })
    const id = () => doc.querySelector('.iss-crumb-id')?.textContent
    const start = id()
    const arrow = (name: string) => doc.querySelector<HTMLButtonElement>('[aria-label="' + name + '"]')!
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

const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

async function teamTip(canvasElement: HTMLElement, { base, row }: { base: string; row: string | null }): Promise<Document> {
  const doc: Document = row ? await openIn(canvasElement, base, row) : (await frameReady(canvasElement, base, (found: Document) => found.querySelector('.iss-page .panel-head .iss-crumb-team'))).doc
  const icon = doc.querySelector('.iss-page .panel-head .iss-crumb-team .ico')!
  const win = doc.defaultView!
  icon.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true, relatedTarget: doc.body }))
  icon.dispatchEvent(new win.MouseEvent('mouseenter', { relatedTarget: doc.body }))
  return doc
}

function focusTeam(doc: Document) {
  const win = doc.defaultView!
  const link = doc.querySelector<HTMLElement>('.iss-page .panel-head .crumb-item:first-child .crumb-label')!
  const here = doc.activeElement || doc.body
  here.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  link.focus()
  return link
}

const tipAt = (width: number, { base, row, crumbs, team = 'Marketing', cutName = false }: { base: string; row: string | null; crumbs: number; team?: string; cutName?: boolean }, shows: boolean): Story => ({
  ...inFrame(base, width, 'Issue header team crumb at ' + width + 'px'),
  name: 'Issue header team crumb in a ' + width + 'px window with ' + crumbs + ' crumbs ' + (cutName ? 'and a cut team name ' : '') + (shows ? 'names the team in a tooltip on hover and on focus' : 'shows its name and no tooltip'),
  play: async ({ canvasElement }) => {
    const doc = await teamTip(canvasElement, { base, row })
    const name = doc.querySelector('.iss-page .panel-head .iss-crumb-team-name')!
    if (cutName) await expect(box(name).width > 1 && name.scrollWidth > name.clientWidth, 'the team name is cut, not folded').toBe(true)
    if (shows) {
      await waitFor(() => expect(doc.querySelector('[role=tooltip]')?.textContent, 'the team crumb tooltip on hover').toBe(team), { timeout: 3000 })
      const win = doc.defaultView!
      const icon = doc.querySelector('.iss-page .panel-head .iss-crumb-team .ico')!
      icon.dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }))
      icon.dispatchEvent(new win.MouseEvent('mouseleave', { relatedTarget: doc.body }))
      await waitFor(() => expect(doc.querySelector('[role=tooltip]'), 'the hover tooltip closes').toBeNull())
      focusTeam(doc)
      await waitFor(() => expect(doc.querySelector('[role=tooltip]')?.textContent, 'the team crumb tooltip on keyboard focus').toBe(team), { timeout: 3000 })
    } else {
      await pause(900)
      await expect(doc.querySelector('[role=tooltip]'), 'no tooltip on the team crumb').toBeNull()
      await expect(shownIn(name) && box(name).width > 1 && name.scrollWidth <= name.clientWidth, 'the team name shows whole').toBe(true)
    }
  },
})

const teamList = { base: 'pages--issue-header-phone', row: 'Review the launch FAQ', crumbs: 3 }
const direct = { base: 'pages--issue-header-phone-direct', row: null, crumbs: 2 }

export const IssueHeaderTeamTipAt390 = tipAt(390, teamList, true)
export const IssueHeaderTeamNoTipAt390Two = tipAt(390, direct, false)
export const IssueHeaderTeamNoTipWide = tipAt(1100, teamList, false)
export const IssueHeaderTeamTipCutAt390 = tipAt(390, { base: 'pages--issue-header-phone-direct-long', row: null, crumbs: 2, team: LONG_TEAM, cutName: true }, true)

const near = (a: number, b: number) => Math.abs(a - b) <= .5
const at = (el: Element, head: Element) => Math.round((box(el).left - box(head).left) * 2) / 2

const foldedBoxAt = (width: number): Story => ({
  ...inFrame(teamList.base, width, 'Issue header folded team crumb at ' + width + 'px'),
  name: 'Issue header in a ' + width + 'px window gives a folded team crumb the same round box as the star and still fits',
  play: async ({ canvasElement }) => {
    const doc = await openIn(canvasElement, teamList.base, teamList.row)
    const head = doc.querySelector('.iss-page .panel-head')!
    const team = head.querySelector('.crumb-item:first-child')!
    const wide = box(head).width > 300
    if (wide) {
      const link = team.querySelector('.crumb-label')!
      const star = head.querySelector('.icon-btn.star')!
      const sep = head.querySelector('.crumb-item:has(.iss-crumb-record) > .sep')!
      const id = head.querySelector('.iss-crumb-id')!
      await expect({ sep: at(sep, head), id: at(id, head) }).toEqual({ sep: 82, id: 93 })
      await waitFor(() => {
        const l = box(link), r = box(star)
        expect(l.width >= 24 && l.height >= 24, 'the folded team link is at least 24 by 24: ' + l.width + ' by ' + l.height).toBe(true)
        expect(near(l.width, r.width) && near(l.height, r.height), 'the folded team link is the star\'s size: ' + l.width + 'x' + l.height + ' and ' + r.width + 'x' + r.height).toBe(true)
        expect(near(l.top + l.height / 2, r.top + r.height / 2), 'the folded team link sits on the star\'s centre line').toBe(true)
        expect(getComputedStyle(link).borderRadius, 'the folded team link is round like the star').toBe(getComputedStyle(star).borderRadius)
      }, { timeout: 3000 })
    } else {
      await expect(shownIn(team), 'at 320 the team crumb folds away').toBe(false)
    }
    expect(head.scrollWidth, 'the header does not overflow').toBeLessThanOrEqual(head.clientWidth)
    for (const label of ['Issue options', 'Previous issue', 'Next issue']) expect(box(head.querySelector('[aria-label="' + label + '"]')!).right, label + ' stays inside the header').toBeLessThanOrEqual(box(head).right + .5)
    if (wide) {
      focusTeam(doc)
      await waitFor(() => expect(doc.querySelector('[role=tooltip]')?.textContent).toBe('Marketing'), { timeout: 3000 })
    }
  },
})

export const IssueHeaderTeamFoldedBoxAt390 = foldedBoxAt(390)
export const IssueHeaderTeamFoldedBoxAt320 = foldedBoxAt(320)

const snugAt = (width: number, { base, row, label, nameWiderThan }: { base: string; row: string | null; label: string; nameWiderThan?: number }): Story => ({
  ...inFrame(base, width, 'Issue header record crumb at ' + width + 'px'),
  name: 'Issue header in a ' + width + 'px window, ' + label + ', keeps the star right after the issue id',
  play: async ({ canvasElement }) => {
    const doc: Document = row ? await openIn(canvasElement, base, row) : (await frameReady(canvasElement, base, (found: Document) => found.querySelector('.iss-page .panel-head .iss-crumb-record'))).doc
    const head = doc.querySelector('.iss-page .panel-head')!
    const crumb = head.querySelector('.crumb')!
    const record = head.querySelector('.crumb-item:has(.iss-crumb-record)')!
    const star = head.querySelector('.icon-btn.star')!
    const gap = parseFloat(getComputedStyle(crumb).columnGap)
    const id = head.querySelector('.iss-crumb-id')!
    const room = gap + parseFloat(getComputedStyle(star).marginLeft)
    await expect(box(star).left - box(id).right, 'the star sits one crumb gap after the issue id').toBeLessThanOrEqual(room + .5)
    await expect(box(record).right - box(id).right, 'the record crumb ends with its id').toBeLessThanOrEqual(.5)
    if (nameWiderThan != null) {
      const name = head.querySelector('.iss-crumb-team-name')!
      await expect(box(name).width, 'the cut team name takes the free room').toBeGreaterThan(nameWiderThan)
    }
    expect(head.scrollWidth, 'the header does not overflow').toBeLessThanOrEqual(head.clientWidth)
  },
})

export const IssueHeaderRecordSnugLongAt390 = snugAt(390, { base: 'pages--issue-header-phone-direct-long', row: null, label: 'a long team name', nameWiderThan: 100.5 })
export const IssueHeaderRecordSnugShortAt390 = snugAt(390, { base: 'pages--issue-header-phone-direct', row: null, label: 'a short team name' })
export const IssueHeaderRecordSnugFoldedAt390 = snugAt(390, { base: 'pages--issue-header-phone', row: 'Review the launch FAQ', label: 'a folded team' })
export const IssueHeaderRecordSnugAt320 = snugAt(320, { base: 'pages--issue-header-phone', row: 'Review the launch FAQ', label: 'a team list' })

export const IssueHeaderPressedArrowTipAt390: Story = {
  ...inFrame(team.base, 390, 'Issue header arrow held at 390px'),
  name: 'Issue header arrow held down in a 390px window names itself beside the arrow, not under the finger',
  play: async ({ canvasElement }) => {
    const doc = await openIn(canvasElement, team.base, team.row)
    const pager = within(within(doc.body).getByRole('group', { name: 'Issues in this list' }))
    const next = pager.getByRole<HTMLButtonElement>('button', { name: 'Next issue' })
    const arrow = next.disabled ? pager.getByRole('button', { name: 'Previous issue' }) : next
    const user = userEvent.setup({ document: doc })
    await user.pointer({ keys: '[TouchA>]', target: arrow })
    const tip = await within(doc.body).findByRole('tooltip', {}, { timeout: 1500 })
    await user.pointer({ keys: '[/TouchA]', target: arrow })
    await pause(300)
    await expect(tip, 'the tip stays after the finger lifts').toBeVisible()
    const at = box(tip)
    const target = box(arrow)
    await expect(at.right <= target.left || at.left >= target.right, 'the tip sits beside the arrow').toBe(true)
    await expect(at.top < target.bottom && at.bottom > target.top, 'the tip sits level with the arrow, not below it').toBe(true)
  },
}
