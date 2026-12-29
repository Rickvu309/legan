import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { update } from '../../../lib/store.ts'
import type { AppState } from '../../../lib/store.ts'
import type { Issue } from '../../../../../shared/index.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { addProjectFiles, addServerDocuments } from '../../workspace/documents/storySetups.ts'

export default {
  title: 'Pages/Sent with a document',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

type Run = NonNullable<AppState['agentRuns']>[number]

const runOf = (run: Partial<Run>) => run as Run
const live = (i: Issue & { archived?: boolean }) => i.team === 'mkt' && !i.archived

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const DECK = 'deck-run-1'
const ASK = 'Make a short review deck for the alert.'
const FOLLOW = 'Add a slide on the send date.'

const deckThread = () => {
  addServerDocuments()
  addProjectFiles()
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    agentRuns: [
      runOf({ id: 'run-deck-1', session: 'story-deck', state: 'done', document: null, sources: [], inputs: [
        { fileId: 'f-brief', path: 'inputs/Client brief Q1.docx', text: 'ok' },
      ] }),
      runOf({ id: 'run-deck-2', session: 'story-deck', state: 'done', document: null, sources: [], inputs: [
        { fileId: 'file-deck-copy-2', path: 'deck.json', document: DECK },
        { fileId: 'file-deck-ref-2', path: 'reference/Land rights memo.md', document: 'doc-run-1' },
      ] }),
      ...(s.agentRuns ?? []),
    ],
    agentSessions: [{
      id: 'story-deck', issue: null, document: DECK, documents: [DECK], project: null, title: 'Land review deck', creator: s.session.me,
      createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: 'story-deck', plan: null, folder: 'work-story-deck',
      runs: [
        { id: 'run-deck-1', state: 'done', startedAt: ago(40), endedAt: ago(35), agent: 'claude', model: 'sonnet' },
        { id: 'run-deck-2', state: 'done', startedAt: ago(20), endedAt: ago(15), agent: 'claude', model: 'sonnet' },
      ],
      activities: [
        { id: 'run-deck-1-ask', runId: 'run-deck-1', at: ago(40), type: 'prompt', body: ASK },
        { id: 'run-deck-1-end', runId: 'run-deck-1', at: ago(35), type: 'response', body: 'The deck has five slides.' },
        { id: 'run-deck-2-ask', runId: 'run-deck-2', at: ago(20), type: 'prompt', body: FOLLOW },
        { id: 'run-deck-2-end', runId: 'run-deck-2', at: ago(15), type: 'response', body: 'Slide six has the send date.' },
      ],
    }, ...s.agentSessions],
  }))
  return '/workbench/story-deck'
}

const lineUnder = (canvasElement: HTMLElement, text: string) => waitFor(() =>
  within(within(canvasElement).getByText(text, { selector: '.as-bubble' }).closest<HTMLElement>('.ses-prompt')!).getByRole('group', { name: 'Sent with' }))

export const SentWithDeckStill: Story = {
  ...page('/workbench', { now: atClock(STORY_NOW), setup: deckThread }),
  name: 'Sent with a deck, a follow-up, still',
  play: async ({ canvasElement }) => {
    const follow = await lineUnder(canvasElement, FOLLOW)
    await expect(within(follow).getAllByRole('link').map(l => l.textContent!.trim())).toEqual(['Land review deck', 'Land rights memo'])
    await expect(within(follow).queryByRole('button', { name: /files?\b/ })).toBeNull()
    const first = await lineUnder(canvasElement, ASK)
    await expect(within(first).queryByRole('link', { name: 'Land review deck' })).toBeNull()
    await expect(within(first).getByRole('button', { name: '1 file' })).toBeVisible()
    await expect(within(canvasElement).queryByText(/deck\.json|Land rights memo\.md/)).toBeNull()
  },
}

const ROOM_ASK = 'Sum up the client call.'
const LONG_NAME = 'Quarterly client summary for the northern region'

const roomThread = (title: string) => () => {
  update(s => {
    const issue = s.issues.find(live)!
    return {
      computer: { ...demoComputer(), ...s.computer, status: 'online' },
      documents: [{ id: 'doc-room', title, team: 'mkt', draft: false, issue: null, owner: null, pinned: false, project: 'q1-launch', createdBy: 'legan', updatedAt: ago(30), updatedBy: 'legan', body: [] }, ...s.documents],
      agentRuns: [runOf({ id: 'run-room', session: 'story-room', state: 'done', issue: issue.id, document: null, sources: [], inputs: [
        { fileId: 'file-room-copy', path: 'summary.md', document: 'doc-room' },
        { fileId: 'f-room-1', path: 'inputs/Call notes.docx', text: 'ok' },
        { fileId: 'f-room-2', path: 'inputs/Agenda.pdf', text: 'ok' },
        { fileId: 'f-room-3', path: 'inputs/Budget.xlsx', text: 'ok' },
      ] }), ...(s.agentRuns ?? [])],
      agentSessions: [{
        id: 'story-room', issue: issue.id, document: null, documents: [], project: null, title: 'Client call', creator: s.session.me,
        createdAt: ago(30), seenAt: ago(1), agent: 'claude', sessionId: 'story-room', plan: null, folder: 'work-story-room',
        runs: [{ id: 'run-room', state: 'done', startedAt: ago(30), endedAt: ago(25), agent: 'claude', model: 'sonnet' }],
        activities: [
          { id: 'run-room-ask', runId: 'run-room', at: ago(30), type: 'prompt', body: ROOM_ASK },
          { id: 'run-room-end', runId: 'run-room', at: ago(25), type: 'response', body: 'The summary is ready.' },
        ],
      }, ...s.agentSessions],
    }
  })
  return '/workbench/story-room'
}

export const SentWithChipRoom: Story = { ...page('/workbench', { now: atClock(STORY_NOW), setup: roomThread('Summary') }), name: 'Sent with an issue, a short document and three files' }
export const SentWithChipRoomLong: Story = { ...page('/workbench', { now: atClock(STORY_NOW), setup: roomThread(LONG_NAME) }), name: 'Sent with an issue, a long document and three files' }

const rowAt320 = async (canvasElement: HTMLElement, base: string) => {
  const { doc } = await frameReady(canvasElement, base, (found: Document) => !!found.querySelector('.ses-sent'))
  return waitFor(() => {
    const row = [...doc.querySelectorAll<HTMLElement>('[role="group"][aria-label="Sent with"]')].find(g => g.closest('.ses-prompt')?.textContent.includes(ROOM_ASK))
    expect(row, 'the Sent with row under the request').toBeTruthy()
    expect(row!.querySelector('.ses-sent-name'), 'the document chip').toBeTruthy()
    return row!
  })
}

const fits = async (row: HTMLElement) => {
  const box = row.getBoundingClientRect()
  await expect(row.scrollWidth, 'the row does not overflow').toBeLessThanOrEqual(row.clientWidth)
  for (const chip of row.querySelectorAll('.btn')) {
    const rect = chip.getBoundingClientRect()
    await expect(rect.right, chip.textContent + ' stays inside the row').toBeLessThanOrEqual(box.right + 0.5)
    await expect(chip.scrollWidth, chip.textContent + ' holds its content').toBeLessThanOrEqual(chip.clientWidth)
  }
}

export const SentWithChipRoomAt320: Story = {
  ...inFrame('pages--sent-with-chip-room', 320, 'Sent with at 320'),
  name: 'Sent with at 320 shows a short document name whole',
  play: async ({ canvasElement }) => {
    const row = await rowAt320(canvasElement, 'pages--sent-with-chip-room')
    const name = row.querySelector<HTMLElement>('.ses-sent-name')!
    await expect(name.textContent).toBe('Summary')
    await expect(name.scrollWidth, 'Summary is not cut').toBeLessThanOrEqual(name.clientWidth)
    await expect(within(row).getByRole('button', { name: '3 files' })).toBeVisible()
    await fits(row)
    await noLonelyChip(row)
  },
}

export const SentWithChipRoomLongAt320: Story = {
  ...inFrame('pages--sent-with-chip-room-long', 320, 'Sent with a long name at 320'),
  name: 'Sent with at 320 ends a long document name in an ellipsis and keeps the file count',
  play: async ({ canvasElement }) => {
    const row = await rowAt320(canvasElement, 'pages--sent-with-chip-room-long')
    const name = row.querySelector<HTMLElement>('.ses-sent-name')!
    await expect(name.textContent).toBe(LONG_NAME)
    await expect(name.scrollWidth, 'the long name is cut').toBeGreaterThan(name.clientWidth)
    await expect(getComputedStyle(name).textOverflow).toBe('ellipsis')
    await expect(within(row).getByRole('button', { name: '3 files' })).toBeVisible()
    await fits(row)
    await noLonelyChip(row)
  },
}

const CARD_ASK = 'Sum up the client call for HAR-2.'
const cardAt = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()

const runCard = (title: string) => () => update(s => {
  const base = s.issues.find(live)
  return {
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    issues: [{ ...base!, id: 'HAR-2', team: 'mkt', title: 'Client call follow-up', project: null, parent: null, draft: false, drafts: [] }, ...s.issues],
    documents: [{ id: 'doc-card', title, team: 'mkt', draft: false, issue: null, owner: null, pinned: false, project: null, createdBy: 'legan', updatedAt: cardAt(45), updatedBy: 'legan', body: [] }, ...s.documents],
    activity: { ...s.activity, 'HAR-2': [{ id: 'session-story-card', kind: 'session', who: 'legan', session: 'story-card', time: '1:09 AM' }] },
    agentRuns: [runOf({ id: 'run-card', session: 'story-card', state: 'done', issue: 'HAR-2', document: null, sources: [], inputs: [
      { fileId: 'file-card-copy', path: 'summary.md', document: 'doc-card' },
      { fileId: 'f-card-1', path: 'inputs/Call notes.docx', text: 'ok' },
      { fileId: 'f-card-2', path: 'inputs/Agenda.pdf', text: 'ok' },
      { fileId: 'f-card-3', path: 'inputs/Budget.xlsx', text: 'ok' },
    ] }), ...(s.agentRuns ?? [])],
    agentSessions: [{
      id: 'story-card', issue: 'HAR-2', document: null, documents: [], project: null, title: 'Client call', creator: s.session.me,
      createdAt: cardAt(40), seenAt: cardAt(46), agent: 'claude', sessionId: 'story-card', plan: null, folder: 'work-story-card',
      runs: [{ id: 'run-card', state: 'done', startedAt: cardAt(40), endedAt: cardAt(45), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: 'run-card-ask', runId: 'run-card', at: cardAt(40), type: 'prompt', body: CARD_ASK },
        { id: 'run-card-end', runId: 'run-card', at: cardAt(45), type: 'response', body: 'The summary is ready.' },
      ],
    }, ...s.agentSessions],
  }
})

const showCard = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const row = await waitFor(() => {
    const found = canvasElement.querySelector('li.ses-card [role="group"][aria-label="Sent with"]')
    expect(found, 'the Sent with row on the run card').toBeTruthy()
    return found
  }, { timeout: 8000 })
  row!.closest('li.ses-card')!.scrollIntoView({ block: 'center' })
}

export const SentWithRunCard: Story = { ...page('/issue/HAR-2', { setup: runCard('Summary') }), name: 'Sent with on an issue run card, HAR-2, a short document and three files', play: showCard }
export const SentWithRunCardLong: Story = { ...page('/issue/HAR-2', { setup: runCard(LONG_NAME) }), name: 'Sent with on an issue run card, HAR-2, a long document and three files', play: showCard }

const cardRowAt320 = async (canvasElement: HTMLElement, id: string) => {
  const { doc } = await frameReady(canvasElement, id, (found: Document) => !!found.querySelector('li.ses-card'))
  return waitFor(() => {
    const row = doc.querySelector<HTMLElement>('li.ses-card [role="group"][aria-label="Sent with"]')
    expect(row, 'the Sent with row on the run card').toBeTruthy()
    expect(within(row!).getByRole('link', { name: 'HAR-2' }), 'the issue chip').toBeTruthy()
    return row!
  })
}

const headWhole = async (row: HTMLElement) => {
  const head = row.closest('li.ses-card')!.querySelector<HTMLElement>('.actfeed-card-head')!
  const action = head.querySelector<HTMLElement>('.actfeed-action')!
  const spare = Math.round(head.querySelector('.spacer')?.getBoundingClientRect().width ?? 0)
  await expect(action.textContent).toBe('finished')
  await expect(action.scrollWidth, `"finished" is cut to ${action.clientWidth}px while the spacer holds ${spare}px`).toBeLessThanOrEqual(action.clientWidth)
}

export const SentWithRunCardAt320: Story = {
  ...inFrame('pages--sent-with-run-card', 320, 'Run card at 320'),
  play: async ({ canvasElement }) => {
    const row = await cardRowAt320(canvasElement, 'pages--sent-with-run-card')
    await headWhole(row)
  },
}

const lineTops = (el: HTMLElement, from: number, to: number) => {
  const doc = el.ownerDocument
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const tops = new Set<number>()
  let at = 0
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    for (let i = 0; i < node.length; i++, at++) {
      if (at < from || at >= to) continue
      const range = doc.createRange()
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      tops.add(Math.round(range.getBoundingClientRect().top))
    }
  }
  return tops.size
}

export const SentWithRunCardKeyAt320: Story = {
  ...inFrame('pages--sent-with-run-card', 320, 'Run card prompt with an issue key'),
  name: 'Run card from 320 to 380, the prompt keeps the issue key HAR-2 on one line',
  play: async ({ canvasElement }) => {
    const { frame, doc, win } = await frameReady(canvasElement, 'pages--sent-with-run-card', (found: Document) => !!found.querySelector('li.ses-card .ses-prompt .as-bubble'))
    await doc.fonts.ready
    const from = CARD_ASK.indexOf('HAR-2')
    const split: number[] = []
    let wrapped = 0
    try {
      for (let width = 320; width <= 380; width++) {
        frame.style.width = width + 'px'
        await new Promise<void>(done => win.requestAnimationFrame(() => win.requestAnimationFrame(() => done())))
        const bubble = doc.querySelector<HTMLElement>('li.ses-card .ses-prompt .as-bubble')!
        await expect(bubble.textContent).toBe(CARD_ASK)
        if (lineTops(bubble, 0, CARD_ASK.length) > 1) wrapped++
        if (lineTops(bubble, from, from + 'HAR-2'.length) > 1) split.push(width)
      }
    } finally {
      frame.style.width = '320px'
    }
    await expect(wrapped, 'the prompt wraps at some width from 320 to 380').toBeGreaterThan(0)
    await expect(split, 'the widths at which HAR-2 is split over two lines').toEqual([])
  },
}

const linesOf = (row: HTMLElement) => {
  const lines: { top: number, chips: HTMLElement[] }[] = []
  for (const chip of row.querySelectorAll<HTMLElement>(':scope > .btn, :scope > * > .btn')) {
    const rect = chip.getBoundingClientRect()
    const line = lines.find(l => Math.abs(l.top - rect.top) < 2)
    if (line) line.chips.push(chip)
    else lines.push({ top: rect.top, chips: [chip] })
  }
  return lines.sort((a, b) => a.top - b.top)
}

const neededBy = (chip: HTMLElement) => {
  const width = chip.getBoundingClientRect().width
  if (!chip.classList.contains('ses-sent-doc')) return width
  const pen = chip.ownerDocument.createElement('canvas').getContext('2d')!
  pen.font = getComputedStyle(chip).font
  return Math.min(width, 12 * pen.measureText('0').width)
}

const noLonelyChip = async (row: HTMLElement) => {
  const style = getComputedStyle(row)
  const room = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const gap = parseFloat(style.columnGap) || 0
  const lines = linesOf(row)
  for (let i = 1; i < lines.length; i++) {
    const above = lines[i - 1]!.chips
    const free = room - above.reduce((sum, chip) => sum + neededBy(chip), 0) - gap * above.length
    const first = lines[i]!.chips[0]!
    await expect(free, `${first.textContent!.trim()} starts a new line while the line above has ${Math.round(free)}px free`).toBeLessThan(neededBy(first))
  }
}

const fitsCard = async (row: HTMLElement) => {
  await fits(row)
  const card = row.closest('li.ses-card')!.getBoundingClientRect()
  await expect(row.getBoundingClientRect().right, 'the row stays inside the run card').toBeLessThanOrEqual(card.right + 0.5)
}

export const SentWithRunCardFootAt320: Story = {
  ...inFrame('pages--sent-with-run-card', 320, 'Run card Sent with at 320'),
  name: 'Run card at 320 shows HAR-2 and Summary whole and 3 files, with no chip alone on a line that had room for it',
  play: async ({ canvasElement }) => {
    const row = await cardRowAt320(canvasElement, 'pages--sent-with-run-card')
    const name = row.querySelector<HTMLElement>('.ses-sent-name')!
    await expect(name.textContent).toBe('Summary')
    await expect(name.scrollWidth, 'Summary is not cut').toBeLessThanOrEqual(name.clientWidth)
    await expect(within(row).getByRole('button', { name: '3 files' })).toBeVisible()
    await fitsCard(row)
    await noLonelyChip(row)
  },
}

const eightShown = async (name: HTMLElement) => {
  await expect(name.textContent).toBe(LONG_NAME)
  await expect(getComputedStyle(name).textOverflow).toBe('ellipsis')
  const pen = name.ownerDocument.createElement('canvas').getContext('2d')!
  pen.font = getComputedStyle(name).font
  const eight = pen.measureText(LONG_NAME.slice(0, 8) + '…').width
  await expect(name.clientWidth, `room for "${LONG_NAME.slice(0, 8)}…" (${Math.ceil(eight)}px)`).toBeGreaterThanOrEqual(Math.ceil(eight))
}

export const SentWithRunCardLongAt320: Story = {
  ...inFrame('pages--sent-with-run-card-long', 320, 'Run card with a long name at 320'),
  name: 'Run card at 320 shows at least 8 characters of a long document name and 3 files, with no chip alone on a line that had room for it',
  play: async ({ canvasElement }) => {
    const row = await cardRowAt320(canvasElement, 'pages--sent-with-run-card-long')
    await eightShown(row.querySelector<HTMLElement>('.ses-sent-name')!)
    await expect(within(row).getByRole('button', { name: '3 files' })).toBeVisible()
    await fitsCard(row)
    await noLonelyChip(row)
  },
}

export const SentWithRunCardLongAt390: Story = {
  ...inFrame('pages--sent-with-run-card-long', 390, 'Run card with a long name at 390'),
  name: 'Run card at 390 keeps HAR-2, a long document name and 3 files on one row',
  play: async ({ canvasElement }) => {
    const row = await cardRowAt320(canvasElement, 'pages--sent-with-run-card-long')
    const lines = linesOf(row)
    await expect(lines.map(l => l.chips.map(c => c.textContent.trim())), 'one row').toHaveLength(1)
    await eightShown(row.querySelector<HTMLElement>('.ses-sent-name')!)
    await fitsCard(row)
  },
}
