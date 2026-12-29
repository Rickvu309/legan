import type { Meta, StoryObj } from '@storybook/react-vite'
import type { Computer, Doc, IssueFile } from '../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { putBackFiles } from './keptUploads.ts'
import { scriptRuns } from './replies.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Build sends',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Width = keyof typeof FLOOR

const DOC: Omit<Doc, 'id' | 'title'> = { team: 'mkt', draft: false, owner: null, pinned: false, createdBy: 'legan', updatedAt: '2026-12-16T09:40:00.000Z', updatedBy: 'legan', body: [], project: null, issue: 'ADV-87' }
const FILES: IssueFile[] = [
  { fileId: 'file_sends_data', name: 'report-data.csv', size: 4096, text: 'ok', lineCount: 80, truncated: false },
  { fileId: 'file_sends_quote', name: 'venue-quote.pdf', size: 20480, text: 'ok', lineCount: 12, truncated: false },
]
const SHORT = ['Report outline', 'House style guide']
const LONG = ['Quarterly client summary for the northern region', 'House style and tone guide for every report', 'Annual report outline with the budget appendix']
const MANY = [...LONG, 'Venue shortlist with prices and dates for spring', 'Speaker briefing notes for the opening session']
const FLOOR = { 320: 29, 390: 40, 1440: 38 }
const STACK_BELOW = 330

const withDocs = (titles: string[]) => () => update(s => ({
  computers: [{ id: 'mach-story', name: 'Studio Mac', status: 'online', agents: [{ id: 'claude', version: '2.1.347', model: 'sonnet' }] } as Computer],
  issues: s.issues.map(i => i.id === 'ADV-87' ? { ...i, project: null, files: FILES } : i),
  documents: [...titles.map((title, n) => ({ ...DOC, id: 'doc-sends-' + n, title })), ...s.documents.filter(d => d.issue !== 'ADV-87')],
}))

export const BuildSendsShort: Story = { ...page('/issue/ADV-87', { setup: withDocs(SHORT) }), name: 'Build sends with two short documents and two files' }
export const BuildSendsLong: Story = { ...page('/issue/ADV-87', { setup: withDocs(LONG) }), name: 'Build sends with three long documents and two files' }
export const BuildSendsMany: Story = { ...page('/issue/ADV-87', { setup: withDocs(MANY) }), name: 'Build sends with five long documents and two files' }
export const BuildSendsLimit: Story = {
  ...page('/issue/ADV-87', { setup: withDocs(Array.from({ length: 62 }, (_, index) => LONG[0] + ' ' + (index + 1))) }),
  name: 'Build sends fifty documents and leaves twelve out',
}

const box = (el: Element | null | undefined) => el!.getBoundingClientRect()

const sendsIn = async (canvasElement: HTMLElement, id: string) => {
  const { doc, win }: { doc: Document; win: Window & typeof globalThis } = await frameReady(canvasElement, id, (found: Document) => !!found.querySelector('.ses-sent-before .ses-sent-name'))
  const row = await waitFor(() => {
    const found = [...doc.querySelectorAll<HTMLElement>('.ses-sent-before')].find(g => g.querySelector('.ses-sent-lead')?.textContent === 'Build sends')
    expect(found, 'the Build sends row').toBeTruthy()
    return found!
  })
  return { doc, win, row }
}

const kept = (name: HTMLElement) => {
  const text = name.firstChild as Text
  const right = box(name).right
  const range = name.ownerDocument.createRange()
  let n = 0
  for (let i = 0; i < text.length; i++) {
    range.setStart(text, i)
    range.setEnd(text, i + 1)
    if (range.getBoundingClientRect().right > right + 0.5) break
    n = i + 1
  }
  return n
}

const stacked = (row: HTMLElement) => box(row.querySelector('.ses-sent-lead')).bottom <= box(row.querySelector('.ses-sent-chips')).top + 0.5
const besideLabel = (row: HTMLElement) => Math.abs(box(row.querySelector('.ses-sent-lead')).top - box(row.querySelector('.ses-sent-chips')).top) < 1

const hover = (doc: Document, el: Element) => {
  const win = doc.defaultView!
  el.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true, relatedTarget: doc.body }))
  el.dispatchEvent(new win.MouseEvent('mouseenter', { relatedTarget: doc.body }))
}
const leave = (doc: Document, el: Element) => {
  const win = doc.defaultView!
  el.dispatchEvent(new win.MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }))
  el.dispatchEvent(new win.MouseEvent('mouseleave', { relatedTarget: doc.body }))
}
const tipOf = (doc: Document) => doc.querySelector('[role=tooltip]')?.textContent ?? null

async function rowHolds(row: HTMLElement, width: Width) {
  const lead = row.querySelector('.ses-sent-lead')!
  await expect(lead.scrollWidth, 'Build sends is whole').toBeLessThanOrEqual(lead.clientWidth)
  await expect(box(lead).height, 'Build sends is on one line').toBeLessThan(30)
  await expect(width < 1440 ? stacked(row) : besideLabel(row), width < 1440 ? 'the label sits above the chips' : 'the label sits beside the chips').toBe(true)
  await expect(row.scrollWidth, 'the row does not overflow').toBeLessThanOrEqual(row.clientWidth)
  for (const chip of row.querySelectorAll('.btn')) await expect(box(chip).right, chip.textContent + ' stays inside the row').toBeLessThanOrEqual(box(row).right + 0.5)
}

async function namesKeep(row: HTMLElement, width: Width) {
  for (const name of row.querySelectorAll<HTMLElement>('.ses-sent-name')) {
    const whole = name.textContent.length
    await expect(Math.min(kept(name), whole), name.textContent + ' keeps at least ' + FLOOR[width] + ' letters').toBeGreaterThanOrEqual(Math.min(FLOOR[width], whole))
  }
}

async function moreFollows(row: HTMLElement) {
  const more = [...row.querySelectorAll('.btn')].find(b => /^\+\d+$/.test(b.textContent.trim()))
  const files = [...row.querySelectorAll('.btn')].find(b => /files?$/.test(b.textContent.trim()))
  const docs = [...row.querySelectorAll('.ses-sent-doc')]
  const last = docs[docs.length - 1]
  const gap = parseFloat(getComputedStyle(row.querySelector('.ses-sent-chips')!).columnGap) || 0
  const room = box(row.querySelector('.ses-sent-chips')).right - box(last).right - gap
  if (room >= box(more).width) await expect(Math.round(box(more).top), '+N sits on the last document’s line').toBe(Math.round(box(last).top))
  if (files) await expect(Math.round(box(more).top), '+N is not alone on its line').toBe(Math.round(box(files).top))
}

async function shortChipsNatural(row: HTMLElement) {
  for (const chip of row.querySelectorAll<HTMLElement>('.ses-sent-doc')) {
    const actual = box(chip).width
    const before = chip.style.cssText
    chip.style.width = 'max-content'
    chip.style.maxWidth = 'none'
    chip.style.minWidth = '0'
    const natural = box(chip).width
    chip.style.cssText = before
    await expect(Math.abs(actual - natural), chip.textContent + ' keeps its natural width').toBeLessThanOrEqual(1)
  }
}

async function cutNamesItself(doc: Document, row: HTMLElement) {
  const name = [...row.querySelectorAll('.ses-sent-name')].find(n => n.scrollWidth > n.clientWidth)
  if (!name) return
  const chip = name.closest('.btn')!
  hover(doc, chip)
  await waitFor(() => expect(tipOf(doc), 'a cut name shows its whole title').toBe(name.textContent), { timeout: 3000 })
  leave(doc, chip)
  await waitFor(() => expect(tipOf(doc)).toBeNull())
}

async function wholeNamesQuiet(doc: Document, row: HTMLElement) {
  const chip = row.querySelector('.ses-sent-doc')!
  hover(doc, chip)
  await new Promise(done => setTimeout(done, 900))
  await expect(tipOf(doc), 'a whole name shows no tooltip').toBeNull()
  leave(doc, chip)
}

const longAt = (id: string, width: Width, what: string, extra?: (row: HTMLElement) => Promise<void>): Story => ({
  ...inFrame(id, width, 'Build sends at ' + width + 'px'),
  name: 'Build sends with ' + what + ' at ' + width + 'px keeps long names readable and names a cut one on hover',
  play: async ({ canvasElement }) => {
    const { doc, row } = await sendsIn(canvasElement, id)
    await rowHolds(row, width)
    await namesKeep(row, width)
    if (extra) await extra(row)
    await cutNamesItself(doc, row)
  },
})

const shortAt = (width: Width): Story => ({
  ...inFrame('pages--build-sends-short', width, 'Build sends at ' + width + 'px'),
  name: 'Build sends with short documents at ' + width + 'px keeps each chip at its natural width with no tooltip',
  play: async ({ canvasElement }) => {
    const { doc, row } = await sendsIn(canvasElement, 'pages--build-sends-short')
    await rowHolds(row, width)
    await shortChipsNatural(row)
    await wholeNamesQuiet(doc, row)
  },
})

export const BuildSendsLongAt320: Story = longAt('pages--build-sends-long', 320, 'three long documents')
export const BuildSendsLongAt390: Story = longAt('pages--build-sends-long', 390, 'three long documents')
export const BuildSendsLongAt1440: Story = longAt('pages--build-sends-long', 1440, 'three long documents')
export const BuildSendsManyAt320: Story = longAt('pages--build-sends-many', 320, 'five long documents', moreFollows)
export const BuildSendsManyAt390: Story = longAt('pages--build-sends-many', 390, 'five long documents', moreFollows)
export const BuildSendsManyAt1440: Story = longAt('pages--build-sends-many', 1440, 'five long documents', moreFollows)
export const BuildSendsShortAt320: Story = shortAt(320)
export const BuildSendsShortAt390: Story = shortAt(390)
export const BuildSendsShortAt1440: Story = shortAt(1440)

export const BuildSendsTipAt320: Story = {
  ...inFrame('pages--build-sends-long', 320, 'Build sends at 320px'),
  name: 'Build sends at 320px names a cut document on hover',
  play: async ({ canvasElement }) => {
    const { doc, row } = await sendsIn(canvasElement, 'pages--build-sends-long')
    const name = row.querySelector('.ses-sent-name')!
    await expect(name.scrollWidth, 'the first long name is cut').toBeGreaterThan(name.clientWidth)
    hover(doc, name.closest('.btn')!)
    await waitFor(() => expect(tipOf(doc)).toBe(LONG[0]), { timeout: 3000 })
  },
}

export const BuildSendsStacksBelowThreshold: Story = {
  ...inFrame('pages--build-sends-long', 1440, 'Build sends at 1440px'),
  name: 'Build sends stacks its label above the chips only when the row is narrower than ' + STACK_BELOW + 'px',
  play: async ({ canvasElement }) => {
    const { win, row } = await sendsIn(canvasElement, 'pages--build-sends-long')
    const style = win.getComputedStyle(row)
    const sides = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)
    const before = row.style.cssText
    const at = (inner: number) => {
      row.style.width = inner + sides + 'px'
      row.style.maxWidth = 'none'
      return stacked(row) ? 'stacked' : besideLabel(row) ? 'beside' : 'neither'
    }
    const lead = row.querySelector('.ses-sent-lead')
    const chip = row.querySelector<HTMLElement>('.ses-sent-doc')!
    const name = chip.querySelector<HTMLElement>('.ses-sent-name')!
    const chipBefore = chip.style.cssText
    const nameBefore = name.style.cssText
    chip.style.cssText = 'flex: none; max-width: none'
    name.style.cssText = 'width: 12ch; flex: none'
    const twelve = box(chip).width
    chip.style.cssText = chipBefore
    name.style.cssText = nameBefore
    const gap = parseFloat(style.columnGap) || 0
    const chipsGap = parseFloat(win.getComputedStyle(row.querySelector('.ses-sent-chips')!).columnGap) || 0
    await expect(STACK_BELOW, 'the threshold is the label plus two 12ch chips').toBe(Math.ceil(box(lead).width + gap + 2 * twelve + chipsGap))
    try {
      await expect([at(STACK_BELOW - 1), at(STACK_BELOW), at(STACK_BELOW + 1)]).toEqual(['stacked', 'beside', 'beside'])
    } finally {
      row.style.cssText = before
    }
  },
}

const withHostedWork = () => {
  const queued = async () => ({ id: 'run-story', state: 'queued' })
  scriptRuns({ start: queued, stop: queued, answer: queued, rerun: queued })
  return () => scriptRuns(null)
}

const draftWithInputs = () => {
  update(s => ({
    projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, resources: [] } : p),
    documents: [{ ...DOC, id: 'launch-plan', title: 'Launch plan', project: 'q1-launch', issue: null }],
  }))
  putBackFiles('issue:mkt', FILES.slice(0, 1))
  setTimeout(() => actions.newIssue?.({ team: 'mkt', project: 'q1-launch', title: 'Prepare the launch report' }), 0)
}

export const NewIssueInputs: Story = {
  ...page('/team/mkt/issues', { setup: draftWithInputs, beforeEach: withHostedWork }),
  name: 'New issue shows the project document and attached file before Build',
  play: async () => {
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    const row = () => dialog.queryByRole('group', { name: 'Build sends' })
    const delegate = dialog.getByRole('button', { name: 'Delegate to Legan' })
    await expect(row()).toBeNull()
    await userEvent.click(dialog.getByRole('button', { name: 'More create options' }))
    await expect(row()).toHaveTextContent('Launch plan')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(row()).toBeNull())
    await userEvent.click(delegate)
    await expect(row()).toHaveTextContent('1 file')
    await userEvent.click(delegate)
    await expect(row()).toBeNull()
    await userEvent.click(delegate)
    await expect(row()).toHaveTextContent('Launch plan')
  },
}

export const AssigneeInputs: Story = {
  ...page('/issue/ADV-87', { setup: withDocs(SHORT), beforeEach: withHostedWork }),
  name: 'The assignee menu shows the files and documents Legan gets',
  play: async () => {
    const assignee = await waitFor(() => {
      const button = screen.getByRole('button', { name: /^Assignee:/ })
      const body = button.closest<HTMLElement>('.iss-body')!
      if (body.clientWidth < 900) expect(button.closest('.iss-inline')).toBeInTheDocument()
      expect(button).toBeInTheDocument()
      expect(button).toBeVisible()
      return button
    })
    await userEvent.click(assignee)
    await waitFor(() => expect(assignee).toHaveAttribute('aria-expanded', 'true'))
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: 'Legan, 2 files, 2 documents' })).toBeVisible())
  },
}

const inputsAt360 = (id: string, selector: string, name: string): Story => ({
  ...inFrame(id, 360, name),
  name,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => found.querySelector(selector))
    const row = doc.querySelector<HTMLElement>(selector)!
    await waitFor(() => expect(row).toBeVisible())
    await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1)
    await expect(box(row).right).toBeLessThanOrEqual(360)
  },
})

export const NewIssueInputsAt360 = inputsAt360('pages--new-issue-inputs', '.ni-body .ses-sent-before', 'New issue shows what Build sends at 360px')
export const AssigneeInputsAt360 = inputsAt360('pages--assignee-inputs', '.iss-input-counts', 'The assignee menu shows input counts at 360px')
