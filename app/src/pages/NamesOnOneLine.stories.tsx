import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
import { update } from '../lib/store.ts'
import { page, pageParameters } from './StoryPage.tsx'

export default {
  title: 'Pages/Names on one line',
  id: 'pages-names',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const NAME = 'Ữ Ẫ Ặ: nghị quyết về hạn ngạch gạo'
const PROJECT = 'q1-launch', TEAM = 'mkt'

const named = () => update(s => ({
  people: s.people.map(one => ({ ...one, name: NAME })),
  teams: s.teams.map(one => one.id === TEAM ? { ...one, name: NAME } : one),
  projects: s.projects.map(one => one.id === PROJECT ? { ...one, name: NAME, milestones: [{ id: 'names-milestone', name: NAME, date: 'Jan 15', done: false, count: 0, total: 0 }] } : one),
  issues: s.issues.map(one => ({ ...one, title: NAME })),
  documents: s.documents.map(one => ({ ...one, title: NAME })),
  agentSessions: s.agentSessions.map(one => ({ ...one, title: NAME })),
  orgViews: s.orgViews.map(one => ({ ...one, name: NAME })),
}))

function lettersIn(box: Element) {
  const walker = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) if (walker.currentNode.textContent!.includes(NAME)) return walker.currentNode as Text
  return null
}

function inkOf(text: Text) {
  const doc = text.ownerDocument, style = doc.defaultView!.getComputedStyle(text.parentElement!)
  const context = doc.createElement('canvas').getContext('2d')!
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const ink = context.measureText(text.data)
  const range = doc.createRange()
  range.selectNodeContents(text)
  const line = range.getBoundingClientRect()
  const baseline = (line.top + line.bottom + ink.fontBoundingBoxAscent - ink.fontBoundingBoxDescent) / 2
  return { top: baseline - ink.actualBoundingBoxAscent, bottom: baseline + ink.actualBoundingBoxDescent }
}

function cutsBetween(text: Text, row: Element) {
  const ink = inkOf(text), cuts: string[] = []
  for (let box = text.parentElement!; box !== row; box = box.parentElement!) {
    const style = box.ownerDocument.defaultView!.getComputedStyle(box)
    if (style.display === 'inline' || style.overflowY === 'visible') continue
    const edge = box.getBoundingClientRect()
    const above = Math.max(0, edge.top - ink.top), below = Math.max(0, ink.bottom - edge.bottom)
    if (above + below > 0) cuts.push(`.${box.className.trim().split(/\s+/).join('.')} (${edge.height.toFixed(2)} px high) cuts ${above.toFixed(2)} px above and ${below.toFixed(2)} px below`)
  }
  return cuts
}

const place = (name: string, path: string, box: string, row: string, height: number): Story => ({
  ...page(path, { setup: named }),
  name,
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    const text = await waitFor(() => {
      const found = [...doc.querySelectorAll(box)].filter(one => one.checkVisibility() && one.closest(row)).map(lettersIn).find(one => one)
      expect(found, `${box} shows the name`).toBeTruthy()
      return found!
    }, { timeout: 8000 })
    await doc.fonts.ready
    const holder = text.parentElement!.closest(row)!, high = holder.getBoundingClientRect().height
    const cuts = cutsBetween(text, holder)
    await expect(cuts.length, `${cuts.join('; ')}; the row is ${high.toFixed(2)} px high`).toBe(0)
    await expect(high, `the row is ${high.toFixed(2)} px high`).toBe(height)
  },
})

const HEAD = '.panel-head'

export const HeaderPlain = place('A name in a page header, a saved view', '/view/launch-by-owner', `${HEAD} .crumb-item:not(.crumb-parent) .crumb-label`, HEAD, 44)
export const HeaderIssue = place('A name in a page header, an issue', '/issue/ADV-82', '.iss-crumb-title', HEAD, 44)
export const HeaderIssueTeam = place('A name in a page header, the team of an issue', '/issue/ADV-82', '.iss-crumb-team-name', HEAD, 44)
export const HeaderProject = place('A name in a page header, a project', `/project/${PROJECT}`, `${HEAD} .crumb-item:not(.crumb-parent) .ws-crumb-name`, HEAD, 44)
export const HeaderDocument = place('A name in a page header, a document', '/document/q1-brief', '.ws-crumb-title', HEAD, 44)
export const HeaderTeamIssues = place('A name in a page header, the issues of a team', `/team/${TEAM}/issues`, `${HEAD} .il-crumb`, HEAD, 44)

export const ListGroup = place('A name over a group of issues', '/view/launch-by-owner', '.list-label', '.group-head', 36)
export const ListIssues = place('A name in a list of issues', `/team/${TEAM}/issues`, '.issue-row .title', '.issue-row', 44)
export const ListProjectIssues = place('A name in the issues of a project', `/project/${PROJECT}?tab=issues`, '.issue-row .title', '.issue-row', 44)
export const ListChats = place('A name in the list of chats', '/workbench/email', '.wsess-item-title', '.wsess-item', 55)
export const ListChatGroup = place('A name over a group of chats', '/workbench/email', '.wsess-group-label', '.wsess-group-head', 28)
export const ListInbox = place('A name in the inbox', '/inbox', '.as-row-title', '.in-row', 52)
export const ListDocumentGroup = place('A name over a group of documents', '/documents?tab=mine', '.ws-gh-label', '.ws-gh', 36)
export const ListDocuments = place('A name in a list of documents', '/documents', '.ws-row .wx-n a', '.ws-row', 48)
export const ListDocumentPlace = place('A name of the place of a document', '/documents', '.ws-row .wx-w > span:last-child', '.ws-row', 48)

export const DetailProperty = place('A name in a property', '/issue/ADV-82', '.proplist-value', '.proplist-row', 28)
export const DetailResource = place('A name in the resources of a project', `/project/${PROJECT}`, '.ws-resdocs .reslink-title', '.reslink', 32)
export const DetailMilestone = place('A name of a milestone', `/project/${PROJECT}`, '.ws-mname', '.ws-mrow', 32)
