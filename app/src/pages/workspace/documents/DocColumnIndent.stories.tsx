import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { getState, update } from '../../../lib/store.ts'
import type { Block, BlockType, DocumentVersion } from '../../../../../shared/index.ts'

const meta = {
  title: 'Pages/Document column indent',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'kiosk-rollout'
const CHANGED = 'Card payments passed cash for the first time, at 61 percent of orders.'
const STEPS = ['Pick the two busiest counters', 'Print the stamp cards', 'Train the morning staff', 'Set up the phone sign-up', 'Run a one-day dry run', 'Fix what the dry run found', 'Start the trial on Monday', 'Count stamps every Friday', 'Ask ten regulars what they think', 'Decide whether to keep it']

function addRollout() {
  const me = getState().session.me
  let n = 0
  const b = (type: BlockType, text: string, extra?: { rows: string[][] }) => ({ id: 'roll-' + ++n, type, text, ...extra }) as Block
  const before = [
    b('p', 'Card payments passed cash for the first time, at 58 percent of orders.'),
    b('table', '', { rows: [['Counter', 'Cups a day', 'Wait'], ['Riverside', '410', '6 min'], ['Station', '275', '4 min']] }),
    b('h', 'Steps'),
    ...STEPS.map(step => b('ol', step)),
  ]
  const after = before.map(block => (block.id === 'roll-1' ? { ...block, text: CHANGED } as Block : block))
  const version = (v: number, extra?: Partial<DocumentVersion>) => ({ id: `ver_${ID}_${v}`, document: ID, n: v, rev: v, at: `2027-01-1${v}T09:00:00.000Z`, applied: true, bytes: 1200, restoredFrom: null, reason: 'edit', by: me, ...extra }) as DocumentVersion
  update(s => ({
    documents: [{
      id: ID, title: 'Phone stamp card rollout', owner: me, pinned: false, body: after, team: 'mkt', visibility: 'Marketing',
      revision: 2, revisions: [{ n: 2, who: 'legan', date: 'Jan 16, 2027', body: after }, { n: 1, who: me, date: 'Jan 15, 2027', body: before }],
      updated: 'Jan 16', group: 'week', touched: Date.now(),
    }, ...s.documents],
    documentVersions: [version(1), version(2, { reason: 'agent', run: 'run-rollout-1', by: 'legan' })],
  }))
}

export const DocumentColumnIndent: Story = { ...page('/document/' + ID, { setup: addRollout }), name: 'Document column indent' }

const PAGE = 'pages--document-column-indent'
export const DocumentColumnIndentAt320: Story = {
  ...inFrame(PAGE, 320, 'Document at 320px'),
  name: 'Document at 320px lines its text up with the panel title and keeps every overhang inside',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, PAGE, (found: Document) => !!found.querySelector('.ws-editor [data-changed]') && found.querySelectorAll('.ws-editor .wx-num').length === STEPS.length)
    const panel = doc.querySelector('.ws-doc-panel')!.getBoundingClientRect()
    const body = doc.querySelector('.panel-body')!
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
    const text = [...doc.querySelectorAll('.ws-editor [data-block]')].filter(el => el.textContent.includes(CHANGED)).at(-1)!
    await expect(text.getBoundingClientRect().left - panel.left, 'body text starts 18px in, with the panel title').toBeLessThanOrEqual(18.5)
    const changed = await waitFor(() => { const found = doc.querySelector('.ws-editor [data-changed]'); expect(found).not.toBeNull(); return found! })
    const marker = changed.getBoundingClientRect().left + parseFloat(win.getComputedStyle(changed, '::after').left)
    await expect(marker, 'the changed-block marker stays inside the panel').toBeGreaterThanOrEqual(panel.left)
    const numbers = [...doc.querySelectorAll('.ws-editor .wx-num')]
    await expect(numbers.at(-1)!.textContent.trim()).toBe('10.')
    for (const number of numbers) await expect(number.getBoundingClientRect().left, number.textContent + ' stays inside the panel').toBeGreaterThanOrEqual(panel.left)
    const edges = [...doc.querySelectorAll('.ws-doc-icon, .ws-doc-titlerow, .ws-doc-titlerow > *, .ws-doc-page, .ws-doc-metarow, .ws-doc-meta')].filter(el => el.getBoundingClientRect().width > 0)
    await expect(edges.length).toBeGreaterThan(2)
    for (const el of edges) await expect(el.getBoundingClientRect().left, el.className + ' stays inside the panel').toBeGreaterThanOrEqual(panel.left)
    await addPageOnTitleEdge(doc)
  },
}

async function addPageOnTitleEdge(doc: Document) {
  const title = doc.querySelector('.ws-doc-title')!.getBoundingClientRect()
  const add = await waitFor(() => { const found = doc.querySelector('.ws-addpage'); expect(found).not.toBeNull(); return found })
  const plus = add!.querySelector('svg')!.getBoundingClientRect()
  await expect(Math.abs(plus.left - title.left), `Add page's plus starts at ${plus.left}, the title at ${title.left}`).toBeLessThanOrEqual(1)
  await expect(add!.getBoundingClientRect().top, 'Add page sits under the title').toBeGreaterThanOrEqual(title.bottom)
}

export const DocumentColumnIndentAt390: Story = {
  ...inFrame(PAGE, 390, 'Document at 390px'),
  name: 'Document at 390px starts Add page on the title\'s left edge',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, PAGE, (found: Document) => !!found.querySelector('.ws-addpage'))
    await addPageOnTitleEdge(doc)
  },
}
