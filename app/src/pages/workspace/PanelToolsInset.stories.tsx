import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { addServerDocuments } from './documents/storySetups.ts'

const meta = {
  title: 'Pages/Panel tools inset',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const ToolsInsetDocument: Story = { ...page('/document/doc-run-1', { setup: addServerDocuments }), name: 'Tools inset base, a document' }
export const ToolsInsetDeck: Story = { ...page('/document/deck-run-1', { setup: addServerDocuments }), name: 'Tools inset base, a deck' }
export const ToolsInsetProject: Story = { ...page('/project/q1-launch'), name: 'Tools inset base, a project' }
export const ToolsInsetIssues: Story = { ...page('/team/mkt/issues'), name: 'Tools inset base, a team issue list' }

const box = (el: Element) => el.getBoundingClientRect()
const shown = (el: Element) => el.getClientRects().length > 0 && box(el).width > 0

const insetAt = (id: string, width: number, what: string, { agentLabel = false }: { agentLabel?: boolean } = {}): Story => ({
  ...inFrame(id, width, 'Tools inset at ' + width + 'px'),
  name: 'Tools row of ' + what + ' in a ' + width + 'px window ends on the inset the header starts on' + (agentLabel ? ' and Agent keeps its label' : ''),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.panel .panel-tools button'))
    const panel = doc.querySelector('.panel')!
    const head = panel.querySelector('.panel-head')!
    const tools = panel.querySelector('.panel-tools')!
    await waitFor(() => {
      const first = [...head.querySelectorAll('button, a, .panel-title')].find(shown)!
      const last = [...tools.querySelectorAll('button, a')].filter(shown).sort((a, b) => box(b).right - box(a).right)[0]!
      const start = box(first).left - box(panel).left
      const end = box(panel).right - (box(tools).right - parseFloat(doc.defaultView!.getComputedStyle(tools).paddingRight))
      expect(Math.abs(end - start), 'the tools row ends ' + end + 'px from the right, the header starts ' + start + 'px from the left').toBeLessThanOrEqual(1)
      expect(tools.scrollWidth, 'the tools row does not overflow').toBeLessThanOrEqual(tools.clientWidth)
      expect(box(last).right, 'the last tool stays inside the panel').toBeLessThanOrEqual(box(panel).right)
      if (agentLabel) {
        const agent = tools.querySelector('.ws-agent')!
        const label = agent.querySelector('.agent-label')!
        expect(shown(label) && box(label).width > 1, 'Agent shows its label').toBe(true)
        expect(box(agent).height, 'Agent keeps its height').toBeGreaterThanOrEqual(28)
        expect(box(agent).top - box(tools).top, 'Agent stays on the first row').toBeLessThan(box(agent).height)
      }
    }, { timeout: 4000 })
  },
})

export const ToolsInsetDocumentAt320 = insetAt('pages--tools-inset-document', 320, 'a document')
export const ToolsInsetDocumentAt390 = insetAt('pages--tools-inset-document', 390, 'a document')
export const ToolsInsetDeckAt320 = insetAt('pages--tools-inset-deck', 320, 'a deck', { agentLabel: true })
export const ToolsInsetDeckAt390 = insetAt('pages--tools-inset-deck', 390, 'a deck')
export const ToolsInsetProjectAt320 = insetAt('pages--tools-inset-project', 320, 'a project')
export const ToolsInsetProjectAt390 = insetAt('pages--tools-inset-project', 390, 'a project')
export const ToolsInsetIssuesAt320 = insetAt('pages--tools-inset-issues', 320, 'a team issue list')
export const ToolsInsetIssuesAt390 = insetAt('pages--tools-inset-issues', 390, 'a team issue list')
