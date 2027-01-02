import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

const meta = { title: 'Pages/Factory agent opens', id: 'pages-factory-agent-opens', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const BASE = 'pages-factory-agent-opens--draft-blueprint'
const FREEZES = 'Freezes this blueprint and REQ-1 as they are now.'
const PAGES = [
  ['blueprint', '/blueprint/BP-1'],
  ['requirement', '/requirement/REQ-1'],
  ['work order', '/work-order/WO-2'],
  ['document', '/factory/invoices/documents/q1-brief'],
  ['test case', '/test-case/TC-1'],
  ['test run', '/test-run/TR-2?case=TC-3'],
] as const

const draft = () => {
  patch('blueprints', getState().blueprints!.find(one => one.key === 'BP-1')!.id, { revision: null, revisionMark: null, approved: null })
  update(s => ({ factoryRevisions: (s.factoryRevisions ?? []).filter(one => one.of !== 'bpr-1') }))
}

export const DraftBlueprint: Story = { ...page('/blueprint/BP-1', { setup: draft }), name: 'A draft blueprint' }

async function framed(canvasElement: HTMLElement) {
  const { doc, win } = await frameReady(canvasElement, BASE, found => found.querySelector('.doc-row'))
  const moves: PerformanceEntry[] = []
  new win.PerformanceObserver(list => moves.push(...list.getEntries())).observe({ type: 'layout-shift' })
  const rest = async () => {
    await new Promise(done => win.setTimeout(done, 800))
    await new Promise(done => win.requestAnimationFrame(() => win.requestAnimationFrame(done)))
  }
  const keys = userEvent.setup({ document: doc })
  const shiftsOnToggle = async () => {
    moves.length = 0
    await keys.keyboard('{Control>}j{/Control}')
    await rest()
    return moves.length
  }
  const go = async (path: string) => {
    win.location.hash = path
    await rest()
  }
  return { doc, go, shiftsOnToggle, keys }
}

const laidOutOnce = (width: number): Story => ({
  ...inFrame(BASE, width, `Record pages at ${width} px`),
  name: `Opening and closing Agent lays each page out once at ${width} px`,
  play: async ({ canvasElement }) => {
    const { go, shiftsOnToggle } = await framed(canvasElement)
    for (const [name, path] of PAGES) {
      await go(path)
      await expect(await shiftsOnToggle(), `${name}: layouts on opening`).toBe(1)
      await expect(await shiftsOnToggle(), `${name}: layouts on closing`).toBe(1)
    }
  },
})

export const LaidOutOnceAt1440 = laidOutOnce(1440)
export const LaidOutOnceAt1180 = laidOutOnce(1180)
export const LaidOutOnceAt1024 = laidOutOnce(1024)

export const ApproveLineInTheHeader: Story = {
  ...inFrame(BASE, 1440, 'Approve in the header'),
  name: 'With Approve in the header, its line is the button’s description and shows on hover',
  play: async ({ canvasElement }) => {
    const { doc, shiftsOnToggle, keys } = await framed(canvasElement)
    await shiftsOnToggle()
    const approve = within(doc.body).getByRole('button', { name: 'Approve' })
    await expect(approve.closest('.panel-head')).not.toBeNull()
    await expect(approve).toHaveAccessibleDescription(FREEZES)
    await expect(doc.querySelector('.doc-column')).not.toHaveTextContent(FREEZES)
    await keys.hover(approve)
    await waitFor(() => expect(within(doc.body).getByRole('tooltip')).toHaveTextContent(FREEZES))
  },
}

export const ApproveLineUnderTheButton: Story = {
  ...inFrame(BASE, 1180, 'Approve under the title'),
  name: 'With Approve under the title, its line stays under the button',
  play: async ({ canvasElement }) => {
    const { doc, shiftsOnToggle } = await framed(canvasElement)
    await shiftsOnToggle()
    const approve = within(doc.body).getByRole('button', { name: 'Approve' })
    const line = within(doc.body).getByText(FREEZES)
    await expect(line).toBeVisible()
    await expect(line.getBoundingClientRect().top).toBeGreaterThanOrEqual(approve.getBoundingClientRect().bottom)
    await expect(line.getBoundingClientRect().top - approve.getBoundingClientRect().bottom).toBeLessThan(24)
  },
}
