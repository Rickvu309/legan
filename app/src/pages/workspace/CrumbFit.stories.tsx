import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { addServerDocuments } from './documents/storySetups.ts'

const meta = {
  title: 'Pages/Crumb fit',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const withDocs = () => addServerDocuments()

type PagePath = [string, (() => unknown)?]

const PATHS = {
  project: ['/project/q1-launch'],
  issues: ['/team/mkt/issues'],
  projects: ['/team/mkt/projects'],
  document: ['/document/doc-run-1', withDocs],
  deck: ['/document/deck-run-1', withDocs],
  issue: ['/issue/MKT-82'],
} satisfies Record<string, PagePath>
const base = ([path, setup]: PagePath, name: string): Story => ({ ...page(path, setup ? { setup } : {}), name })
export const CrumbFitProject = base(PATHS.project, 'Crumb fit base, a project')
export const CrumbFitDocument = base(PATHS.document, 'Crumb fit base, a document in a project')
export const CrumbFitDeck = base(PATHS.deck, 'Crumb fit base, a deck in a project')
export const CrumbFitIssue = base(PATHS.issue, 'Crumb fit base, an issue')
export const CrumbFitIssues = base(PATHS.issues, 'Crumb fit base, a team issue list')
export const CrumbFitProjects = base(PATHS.projects, 'Crumb fit base, a team project list')

const box = (el: Element) => el.getBoundingClientRect()
const FLEX = ['flex', 'inline-flex']

function badCuts(head: Element) {
  const win = head.ownerDocument.defaultView!
  return [...head.querySelectorAll('.crumb, .crumb *')].filter(el => {
    const s = win.getComputedStyle(el)
    if (!['hidden', 'clip'].includes(s.overflowX) || box(el).width <= 1) return false
    if (el.scrollWidth <= el.clientWidth + 1) return false
    const text = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim())
    return !text || FLEX.includes(s.display) || s.textOverflow !== 'ellipsis'
  }).map(el => el.className + ' "' + el.textContent.trim() + '"')
}

const fitAt = (id: string, width: number, what: string): Story => ({
  ...inFrame(id, width, 'Crumbs at ' + width + 'px'),
  name: 'Crumbs of ' + what + ' in a ' + width + 'px window fit the header, and a cut name ends in an ellipsis',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.panel-head .crumb'))
    const head = doc.querySelector('.panel-head')!
    await waitFor(() => {
      expect(badCuts(head), 'every cut crumb name ends in an ellipsis').toEqual([])
      expect(head.scrollWidth, 'the header does not overflow').toBeLessThanOrEqual(head.clientWidth)
      const title = box(head.querySelector('.panel-title')!)
      for (const item of head.querySelectorAll('.crumb-item')) if (box(item).width > 0) expect(box(item).right, 'a crumb stays inside the title').toBeLessThanOrEqual(title.right + .5)
    }, { timeout: 4000 })
  },
})

export const CrumbFitProjectAt320 = fitAt('pages--crumb-fit-project', 320, 'a project')
export const CrumbFitProjectAt390 = fitAt('pages--crumb-fit-project', 390, 'a project')
export const CrumbFitDocumentAt320 = fitAt('pages--crumb-fit-document', 320, 'a document')
export const CrumbFitDocumentAt390 = fitAt('pages--crumb-fit-document', 390, 'a document')
export const CrumbFitDeckAt320 = fitAt('pages--crumb-fit-deck', 320, 'a deck')
export const CrumbFitDeckAt390 = fitAt('pages--crumb-fit-deck', 390, 'a deck')
export const CrumbFitIssueAt320 = fitAt('pages--crumb-fit-issue', 320, 'an issue')
export const CrumbFitIssueAt390 = fitAt('pages--crumb-fit-issue', 390, 'an issue')
export const CrumbFitIssuesAt320 = fitAt('pages--crumb-fit-issues', 320, 'a team issue list')
export const CrumbFitIssuesAt390 = fitAt('pages--crumb-fit-issues', 390, 'a team issue list')
export const CrumbFitProjectsAt320 = fitAt('pages--crumb-fit-projects', 320, 'a team project list')
export const CrumbFitProjectsAt390 = fitAt('pages--crumb-fit-projects', 390, 'a team project list')
