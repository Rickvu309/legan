import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button, Input, Popover, Stack, usePopover } from '../../design-system/index.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { update } from '../../lib/store.ts'
import type { ProjectsView, Update } from '../../../../shared/index.ts'
import './issue.css'

const meta = {
  title: 'Pages/Issue and project, worst case',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LONG_PERSON = 'Nguyễn Thị Phương Thảo Trần-Hoàng Bảo Ngọc Minh Châu'
const LONG_TEAM = 'Phòng Kinh doanh và Chăm sóc khách hàng doanh nghiệp khu vực phía Nam'
const LONG_INITIATIVE = 'Mở rộng thị trường Đông Nam Á cho dòng sản phẩm mới và các đối tác phân phối'
const LONG_LABEL = 'Khách hàng doanh nghiệp vừa và nhỏ ưu tiên cao cần duyệt trước quý sau'
const LONG_DOCUMENT = 'Biên bản nghiệm thu và thanh lý hợp đồng dịch vụ kế toán trọn gói năm 2026'
const LONG_MILESTONE = 'Hoàn tất đối chiếu công nợ và ký biên bản nghiệm thu với toàn bộ khách hàng'
const LONG_FILE = 'Bao_cao_tai_chinh_hop_nhat_quy_4_2026_ban_cuoi_da_ky_so_0042_gui_kiem_toan.pdf'
const LONG_ADDRESS = 'ketoan.congno.khachhang.doanhnghiep@northwindindustriesholdings.example'
const LONG_LINK = 'https://files.northwind.example/s/9fK2mQ7vXc4LtR8wZb1NpY6hJd3GsA5eUoTiVrCkMnBqWxElPaDfGh'

const box = (el: Element): DOMRect => el.getBoundingClientRect()

const words = (el: Element): DOMRect => {
  const node = [...el.childNodes].find(child => child.nodeType === 3 && child.textContent!.trim())!
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(node)
  return range.getBoundingClientRect()
}

const leaves = (inner: DOMRect, outer: DOMRect) =>
  inner.left < outer.left - .5 || inner.right > outer.right + .5 || inner.top < outer.top - .5 || inner.bottom > outer.bottom + .5

const cut = (el: Element) => el.scrollWidth > el.clientWidth + .5

const withText = (root: ParentNode, selector: string, text: string) =>
  [...root.querySelectorAll<HTMLElement>(selector)].find(el => el.textContent.includes(text))!

const holding = (root: Element, text: string) =>
  [root as HTMLElement, ...root.querySelectorAll<HTMLElement>('*')].find(el => [...el.childNodes].some(child => child.nodeType === 3 && child.textContent === text))!

const shown = (el: Element): DOMRect =>
  ['hidden', 'clip'].includes(el.ownerDocument.defaultView!.getComputedStyle(el).overflowX) ? box(el) : words(el)

const longIssue = () => update(s => ({
  labels: s.labels.map(l => l.id === 'email' ? { ...l, name: LONG_LABEL } : l),
  issues: s.issues.map(i => i.id === 'ADV-1' ? {
    ...i, title: LONG_FILE,
    source: { kind: 'email', name: LONG_PERSON, from: LONG_ADDRESS, message: 'in_worst_mail', at: '2026-12-15T09:00:00.000Z' },
  } : i),
  activity: {
    ...s.activity,
    'ADV-1': [
      { id: 'wi-e1', kind: 'event', who: 'mv', text: 'added a file', time: 'Jan 5', attach: [LONG_FILE] },
      { id: 'wi-c1', kind: 'comment', who: 'mv', text: 'Bản quét đã ký.', time: 'Jan 6', attach: [LONG_FILE] },
    ],
  },
}))

export const IssueWorstNames: Story = {
  ...page('/issue/ADV-1', { setup: longIssue }),
  name: 'A work item where every name is long',
}

const ISSUE = 'pages--issue-worst-names'
const issueAt390 = async (canvasElement: HTMLElement) => {
  const { doc } = await frameReady(canvasElement, ISSUE, (found: Document) => !!found.querySelector('.iss-label') && !!withText(found, '.actfeed-card', 'Bản quét đã ký.'))
  await doc.fonts.ready
  return doc
}

export const IssueWorstLabel: Story = {
  ...inFrame(ISSUE, 390, 'A long label at 390px'),
  name: 'At 390px a long label stays inside its pill and the column',
  play: async ({ canvasElement }) => {
    const doc = await issueAt390(canvasElement)
    const label = withText(doc, '.iss-label', LONG_LABEL)
    await expect(label, 'the label is shown').toBeTruthy()
    const faults = [
      ...(leaves(words(label), box(label)) ? ['the words leave the pill'] : []),
      ...(box(label).right > box(doc.querySelector('.iss-main')!).right + .5 ? ['the pill leaves the column'] : []),
    ]
    await expect(faults).toEqual([])
  },
}

export const IssueWorstFiles: Story = {
  ...inFrame(ISSUE, 390, 'Long file names in the activity at 390px'),
  name: 'At 390px a long file name in a comment and in an event stays inside its chip and the column',
  play: async ({ canvasElement }) => {
    const doc = await issueAt390(canvasElement)
    const edge = box(doc.querySelector('.iss-main')!).right + .5
    const chips = [...doc.querySelectorAll('.cm-files .ni-file, .ev-files .ni-file')]
    await expect(chips, 'one chip in the comment and one in the event').toHaveLength(2)
    const faults = chips.flatMap(chip => {
      const place = chip.closest('.cm-files') ? 'comment' : 'event'
      return [
        ...(leaves(words(chip), box(chip)) ? [place + ': the name leaves the chip'] : []),
        ...(box(chip).right > edge ? [place + ': the chip leaves the column'] : []),
      ]
    })
    await expect(faults).toEqual([])
  },
}

export const IssueWorstSource: Story = {
  ...inFrame(ISSUE, 390, 'A long sender address at 390px'),
  name: 'At 390px a long sender address stays inside the column',
  play: async ({ canvasElement }) => {
    const doc = await issueAt390(canvasElement)
    const from = withText(doc, '.tri-from', LONG_ADDRESS)
    await expect(from, 'the sender is shown').toBeTruthy()
    await expect(words(from).right, 'the address ends inside the column').toBeLessThanOrEqual(box(doc.querySelector('.iss-main')!).right + .5)
  },
}

export const NewIssueWorstParent: Story = {
  ...inFrame(ISSUE, 390, 'A sub-issue of a long title at 390px'),
  name: 'At 390px New issue keeps the long title of the parent inside the window',
  play: async ({ canvasElement }) => {
    const doc = await issueAt390(canvasElement)
    const frame = within(doc.body)
    await userEvent.click(frame.getByRole('button', { name: 'Issue options' }))
    await userEvent.click(await frame.findByRole('menuitem', { name: /^Add sub-issue/ }))
    const parent = await waitFor(() => {
      const found = doc.querySelector('.ni-parent')
      expect(found).toBeTruthy()
      return found!
    })
    await expect(parent, 'it names the parent').toHaveTextContent(LONG_FILE)
    const range = doc.createRange()
    range.selectNodeContents(parent)
    await expect(range.getBoundingClientRect().right, 'the title ends inside its row').toBeLessThanOrEqual(box(parent).right + .5)
  },
}

const longUpdate: Update = {
  id: 'wp-u1', kind: 'project', target: 'q1-launch', who: 'ln', date: 'Jan 14', health: 'On track', style: 'plain',
  lines: ['Bản đã ký: ' + LONG_LINK], summary: 'Bản đã ký', links: [{ type: 'doc', id: 'q1-brief' }],
}

const longProject = () => update(s => {
  const labels = s.labels.slice(0, 3).map(l => l.id)
  return {
    teams: s.teams.map(t => t.id === 'mkt' ? { ...t, name: LONG_TEAM } : t),
    people: s.people.map(p => p.id === 'ln' ? { ...p, name: LONG_PERSON } : p),
    initiatives: s.initiatives.map(i => i.id === 'q1-growth' ? { ...i, name: LONG_INITIATIVE } : i),
    labels: s.labels.map((l, i) => i === 0 ? { ...l, name: LONG_LABEL } : l),
    documents: s.documents.map(d => d.id === 'q1-brief' ? { ...d, title: LONG_DOCUMENT } : d),
    projects: s.projects.map(p => p.id === 'q1-launch' ? {
      ...p, labels,
      milestones: [{ id: 'wp-m1', name: LONG_MILESTONE, date: 'Jan 15', done: false, count: 3, total: 12 }],
      comments: [{ id: 'wp-c1', who: 'mv', text: LONG_LINK, time: 'Jan 14' }],
      activity: [{ id: 'wp-a1', who: 'mv', text: 'linked ' + LONG_FILE, time: 'Jan 12' }],
    } : p),
    updates: [longUpdate],
  }
})

export const ProjectWorstNames: Story = {
  ...page('/project/q1-launch', { setup: longProject }),
  name: 'A project where every name is long',
}

export const ProjectWorstActivity: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: longProject }),
  name: 'The activity of a project with long links and names',
}

const ACTIVITY = 'pages--project-worst-activity'
const activityAt390 = async (canvasElement: HTMLElement) => {
  const { doc } = await frameReady(canvasElement, ACTIVITY, (found: Document) => !!withText(found, '.ws-upd', LONG_DOCUMENT) && !!withText(found, '.ws-event', LONG_FILE))
  await doc.fonts.ready
  return doc
}

export const ProjectWorstText: Story = {
  ...inFrame(ACTIVITY, 390, 'Long links in the activity of a project at 390px'),
  name: 'At 390px a long link in an update, a comment and an event of a project stays inside its card',
  play: async ({ canvasElement }) => {
    const doc = await activityAt390(canvasElement)
    const places: [string, Element, Element][] = [
      ['update', withText(doc, '.ws-upd:not(.wx-comment) .ws-upd-plain p', LONG_LINK), withText(doc, '.ws-upd:not(.wx-comment)', LONG_LINK)],
      ['comment', withText(doc, '.wx-comment .ws-upd-plain p', LONG_LINK), withText(doc, '.wx-comment', LONG_LINK)],
      ['event', withText(doc, '.ws-event > span:last-child', LONG_FILE), doc.querySelector('.ws-updates')!],
    ]
    for (const [place, text] of places) await expect(text, 'the ' + place + ' is shown').toBeTruthy()
    await expect(places.filter(([, text, holder]) => words(text).right > box(holder).right + .5).map(([place]) => place), 'every text ends inside its card').toEqual([])
  },
}

export const ProjectWorstUpdateDocument: Story = {
  ...inFrame(ACTIVITY, 390, 'A long document name under an update at 390px'),
  name: 'At 390px the long name of a document under a project update stays inside the card',
  play: async ({ canvasElement }) => {
    const doc = await activityAt390(canvasElement)
    const chip = withText(doc, '.ws-upd .ws-lchip', LONG_DOCUMENT)
    await expect(chip, 'the document is shown').toBeTruthy()
    await expect(box(chip).right, 'the chip ends inside the card').toBeLessThanOrEqual(box(chip.closest('.ws-upd')!).right + .5)
  },
}

const PROJECT = 'pages--project-worst-names'
const detailsOpen = async (canvasElement: HTMLElement) => {
  const { doc } = await frameReady(canvasElement, PROJECT, (found: Document) => !!found.querySelector('[aria-label="Open project details"], [aria-label="Project details"]'))
  await doc.fonts.ready
  if (!doc.querySelector('.ws-insp')) await userEvent.click(within(doc.body).getByRole('button', { name: 'Open project details' }))
  const panel = await waitFor(() => {
    const found = doc.querySelector('.ws-insp')
    expect(found).toBeTruthy()
    return found!
  })
  return { doc, panel }
}
const tooltipOver = async (doc: Document, el: Element) => {
  el.scrollIntoView({ block: 'center' })
  await userEvent.hover(el)
  return within(doc.body).findByRole('tooltip', {}, { timeout: 2000 })
}

export const ProjectWorstLabels: Story = {
  ...inFrame(PROJECT, 1280, 'Three labels in the details of a project'),
  name: 'Labels cut in the project details are all named in a tooltip',
  play: async ({ canvasElement }) => {
    const { doc, panel } = await detailsOpen(canvasElement)
    const value = panel.querySelector('.ws-plabel')!.closest('.proplist-value')!
    const names = [...value.querySelectorAll('.ws-plabel')].map(el => el.textContent)
    await expect(names, 'the project has three labels').toHaveLength(3)
    await expect(cut(value), 'the labels do not fit').toBe(true)
    const tip = await tooltipOver(doc, value.closest('.proplist-row')!)
    for (const name of names) await expect(tip).toHaveTextContent(name)
  },
}

export const ProjectWorstMilestone: Story = {
  ...inFrame(PROJECT, 1280, 'A long milestone in the details of a project'),
  name: 'A milestone cut in the project details is named in a tooltip',
  play: async ({ canvasElement }) => {
    const { doc, panel } = await detailsOpen(canvasElement)
    const name = withText(panel, '.ws-mname', LONG_MILESTONE)
    await expect(cut(name), 'the name does not fit').toBe(true)
    await expect(await tooltipOver(doc, name)).toHaveTextContent(LONG_MILESTONE)
  },
}

export const ProjectWorstProgress: Story = {
  ...inFrame(PROJECT, 1280, 'A long person in the progress of a project'),
  name: 'A person cut in the project progress is named in a tooltip',
  play: async ({ canvasElement }) => {
    const { doc, panel } = await detailsOpen(canvasElement)
    const name = withText(panel, '.ws-pgroup-name', LONG_PERSON)
    await expect(cut(name), 'the name does not fit').toBe(true)
    await expect(await tooltipOver(doc, name)).toHaveTextContent(LONG_PERSON)
  },
}

const namesOnly: ProjectsView = {
  layout: 'list', grouping: 'none', ordering: 'manual', dir: 'asc', closed: 'all', collapsed: {},
  props: { priority: false, status: false, health: false, lead: false, target: false, issues: false, teams: true, initiatives: true, labels: true },
}

export const ProjectsWorstColumns: Story = {
  ...page('/projects', { setup: () => { longProject(); update({ projectsView: namesOnly }) } }),
  name: 'Projects with the columns Teams, Initiatives and Labels',
}

const COLUMNS = 'pages--projects-worst-columns'
export const ProjectsWorstCells: Story = {
  ...inFrame(COLUMNS, 1280, 'Long names in the columns of the project list'),
  name: 'A long team, initiative and label in the project list end in an ellipsis inside their cell',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, COLUMNS, (found: Document) => !!found.querySelector('[data-project="q1-launch"]') && !!found.querySelector('.ws-llabels'))
    await doc.fonts.ready
    const row = doc.querySelector('[data-project="q1-launch"]')!.closest('tr')!
    const names = [LONG_TEAM, LONG_INITIATIVE, LONG_LABEL]
    for (const name of names) await expect(holding(row, name), name + ' is in the row').toBeTruthy()
    const faults = names.filter(name => {
      const el = holding(row, name)
      return doc.defaultView!.getComputedStyle(el).textOverflow !== 'ellipsis' || box(el).right > box(el.closest('td')!).right + .5
    })
    await expect(faults).toEqual([])
  },
}

export const TeamProjectsWorstNames: Story = {
  ...page('/team/mkt/projects', { setup: longProject }),
  name: 'The projects of a team with a long name',
}

const TEAM = 'pages--team-projects-worst-names'
const newProjectAt390 = async (canvasElement: HTMLElement) => {
  const { doc } = await frameReady(canvasElement, TEAM, (found: Document) => !!found.querySelector('[data-project="q1-launch"]'))
  await doc.fonts.ready
  const frame = within(doc.body)
  await userEvent.click(frame.getByRole('button', { name: 'New project' }))
  return { doc, dialog: await frame.findByRole('dialog', { name: 'New project' }) }
}

export const NewProjectWorstTeam: Story = {
  ...inFrame(TEAM, 390, 'New project for a team with a long name at 390px'),
  name: 'At 390px New project keeps a long team name inside its pill and the window',
  play: async ({ canvasElement }) => {
    const { dialog } = await newProjectAt390(canvasElement)
    const team = dialog.querySelector('.ws-np-team')!
    await expect(team, 'the team is chosen').toHaveTextContent(LONG_TEAM)
    const faults = [
      ...(leaves(shown(holding(team, LONG_TEAM)), box(team)) ? ['the name leaves the pill'] : []),
      ...(box(within(dialog).getByRole('button', { name: 'Discard project' })).right > box(dialog).right + .5 ? ['Discard leaves the window'] : []),
    ]
    await expect(faults).toEqual([])
  },
}

export const NewProjectWorstChips: Story = {
  ...inFrame(TEAM, 390, 'New project with a long lead and initiative at 390px'),
  name: 'At 390px New project keeps a long lead and initiative inside the window',
  play: async ({ canvasElement }) => {
    const { doc, dialog } = await newProjectAt390(canvasElement)
    for (const [label, name] of [[/^Lead/, LONG_PERSON], [/^Initiative/, LONG_INITIATIVE]] as const) {
      await userEvent.click(within(dialog).getByRole('button', { name: label }))
      const option = await waitFor(() => {
        const found = withText(doc, '[role^="menuitem"]', name)
        expect(found).toBeTruthy()
        return found
      })
      await userEvent.click(option)
      await waitFor(() => expect(withText(dialog, '.ws-pchip', name)).toBeTruthy())
    }
    const edge = box(dialog.querySelector('.ws-pchips')!).right + .5
    await expect([LONG_PERSON, LONG_INITIATIVE].filter(name => box(withText(dialog, '.ws-pchip', name)).right > edge), 'every chip ends inside the form').toEqual([])
  },
}

const settled = (el: Element) => Promise.all(el.getAnimations().map(animation => animation.finished))

export const IssueReactionByKeys: Story = {
  ...page('/issue/ADV-1'),
  name: 'A reaction can be added with the keyboard alone',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const [trigger] = await c.findAllByRole('button', { name: 'Add reaction' })
    trigger!.focus()
    await userEvent.keyboard('{Enter}')
    const picker = within(await screen.findByRole('dialog', { name: 'Add reaction' }))
    await waitFor(() => expect(picker.getByRole('button', { name: 'React with 👍' }), 'the first reaction has the focus').toHaveFocus())
    await userEvent.tab()
    await expect(picker.getByRole('button', { name: 'React with 👎' }), 'Tab goes to the next reaction').toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByRole('button', { name: '👎 1, remove your reaction' })).toBeVisible()
    await waitFor(() => expect(trigger, 'the focus returns to the button').toHaveFocus())
  },
}

export const CommentReactionByKeys: Story = {
  ...page('/issue/ADV-1'),
  name: 'The buttons of a comment stay visible while its reactions are open by key',
  play: async ({ canvasElement }) => {
    const comment = within(await within(canvasElement).findByRole('article', { name: 'Comment by Lan Nguyễn' }))
    const trigger = comment.getByRole('button', { name: 'Add reaction' })
    const tools = trigger.closest('.cm-tools')!
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    const picker = within(await screen.findByRole('dialog', { name: 'Add reaction' }))
    await waitFor(() => expect(picker.getByRole('button', { name: 'React with 👍' })).toHaveFocus())
    await settled(tools)
    await expect(getComputedStyle(tools).opacity, 'the buttons are visible').toBe('1')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(trigger, 'the focus returns to the button').toHaveFocus())
  },
}

function Suggesting() {
  const [text, setText] = useState('')
  const [field, setField] = useState<HTMLInputElement | null>(null)
  const pointed = usePopover<HTMLButtonElement>()
  return (
    <Stack gap={3} style={{ padding: 24, width: 280 }}>
      <Input ref={setField} aria-label="Message" value={text} onChange={e => setText(e.target.value)} />
      {text && <Popover anchor={field} onClose={() => setText('')} label="Suggestions" className="add-menu"><Button kind="ghost">First suggestion</Button></Popover>}
      <Button ref={pointed.ref} aria-expanded={pointed.open} onClick={pointed.toggle}>Options</Button>
      {pointed.open && <Popover anchor={pointed.anchor} onClose={pointed.close} label="Options" className="add-menu"><Button kind="ghost">First option</Button></Popover>}
    </Stack>
  )
}

export const PopoverLeavesTyping: Story = {
  render: () => <Suggesting />,
  name: "A popover opened by typing or by the pointer doesn't take the focus",
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = c.getByRole('textbox', { name: 'Message' })
    await userEvent.click(field)
    await userEvent.keyboard('a')
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Suggestions' })).toBeVisible())
    await userEvent.keyboard('n')
    await expect(field, 'typing goes on in the field').toHaveFocus()
    await expect(field).toHaveValue('an')
    await userEvent.clear(field)
    const options = c.getByRole('button', { name: 'Options' })
    await userEvent.click(options)
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Options' })).toBeVisible())
    await expect(options, 'the pointer leaves the focus on the button').toHaveFocus()
  },
}

const MANY = 60
const CHOSEN = 'many-55'
const withManyProjects = () => update(s => ({
  projects: [...s.projects, ...Array.from({ length: MANY }, (_, i) => ({ ...s.projects.find(p => p.id === 'q1-launch')!, id: `many-${i + 1}`, name: `Client ${i + 1}: yearly review` }))],
  issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, project: CHOSEN } : i),
}))

export const IssueManyProjects: Story = {
  ...page('/issue/ADV-1', { setup: withManyProjects }),
  name: 'With many projects, the search field stays in view and the marked row stands below it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /Project: Client 55/ }))
    const field = await screen.findByRole('textbox', { name: 'Move to project…' })
    const popover = box(field.closest('.popover')!)
    await expect(field.closest('.popover')!.scrollHeight, 'the menu is longer than its window').toBeGreaterThan(popover.height)
    const inView = (words: string) => waitFor(() => {
      const frame = box(field.closest('.popover')!)
      const search = box(field.closest('.menu-search')!)
      const marked = document.getElementById(field.getAttribute('aria-activedescendant')!)!
      expect(marked, 'the expected row is marked').toHaveTextContent(words)
      expect(search.top, 'the search field starts inside the menu').toBeGreaterThanOrEqual(frame.top - .5)
      expect(search.bottom, 'the search field ends inside the menu').toBeLessThanOrEqual(frame.bottom + .5)
      expect(document.elementFromPoint(box(field).left + 4, (search.top + search.bottom) / 2), 'nothing covers the search field').toBe(field)
      expect(box(marked).top, 'the marked row is below the search field').toBeGreaterThanOrEqual(search.bottom - .5)
      expect(box(marked).bottom, 'the marked row ends inside the menu').toBeLessThanOrEqual(frame.bottom + .5)
    })
    await inView('Client 55: yearly review')
    await userEvent.keyboard('{End}')
    await inView('Create new project…')
    await userEvent.keyboard('{Home}')
    await inView('No project')
  },
}

const EDGE = 3
const CUT = 10
const pointAtCutRow = async (field: Element, scroller: Element, end: 'top' | 'bottom', edge: number) => {
  const at = { x: box(scroller).left + box(scroller).width / 2, y: end === 'top' ? edge + EDGE : edge - EDGE }
  const under = () => document.elementFromPoint(at.x, at.y)?.closest('.menu-item')
  scroller.scrollTop = scroller.scrollHeight / 2
  const cut = under()!
  scroller.scrollTop += end === 'top' ? box(cut).top - edge + CUT : box(cut).bottom - edge - CUT
  await expect(under(), 'the pointer is on the row that is cut').toBe(cut)
  await userEvent.hover(cut)
  await waitFor(() => {
    expect(field, 'the row is marked').toHaveAttribute('aria-activedescendant', cut.id)
    expect(Math.abs((end === 'top' ? box(cut).top : box(cut).bottom) - edge), 'the row ends exactly at the edge').toBeLessThanOrEqual(1)
  })
  await expect(under(), 'the same row is still under the pointer').toBe(cut)
}

export const IssueManyProjectsPointer: Story = {
  ...page('/issue/ADV-1', { setup: withManyProjects }),
  name: 'In a long menu the row under the pointer stays under it when it is marked',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /Project: Client 55/ }))
    const field = await screen.findByRole('textbox', { name: 'Move to project…' })
    const menu = field.closest('.popover')!
    await settled(menu)
    await pointAtCutRow(field, menu, 'bottom', box(menu).bottom)
    await pointAtCutRow(field, menu, 'top', box(field.closest('.menu-search')!).bottom)
  },
}

export const IssueMenuNames: Story = {
  ...page('/issue/ADV-1'),
  name: 'Each property menu of an issue is named after its property',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const names: (string | null)[] = []
    for (const property of [/Status: /, /Priority: /, /Assignee: /, /, change labels$/, /Project: /]) {
      await userEvent.click(await c.findByRole('button', { name: property }))
      names.push((await screen.findByRole('menu')).getAttribute('aria-label'))
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    }
    await expect(names).toEqual(['Status', 'Priority', 'Assignee', 'Labels', 'Project'])
  },
}

export const IssueAssigneeMenuNames: Story = {
  ...page('/issue/ADV-1'),
  name: 'A person in the assignee menu is read by name, without the initials of the picture',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /Assignee: / }))
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: /^Lan Nguyễn/ })).toBeVisible())
  },
}

export const IssueAssigneeRowName: Story = {
  ...page('/issue/ADV-1'),
  name: 'The assignee button of an issue is read with its property first, not with initials',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: /^Assignee: / })).toBeVisible()
  },
}

export const IssueActivityNames: Story = {
  ...page('/issue/ADV-1'),
  name: 'Beside a name in the activity the initials of the picture are not read',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('article', { name: 'Comment by Lan Nguyễn' })
    const rows = [...canvasElement.querySelectorAll('.actfeed-event, .actfeed-card-head')].filter(row => row.querySelector('.actfeed-glyph .avatar') && row.querySelector('.actfeed-actor'))
    await expect(rows.some(row => row.matches('.actfeed-event')), 'an event has a picture and a name').toBe(true)
    await expect(rows.some(row => row.matches('.actfeed-card-head')), 'a comment has a picture and a name').toBe(true)
    await expect(rows.filter(row => !row.querySelector('.actfeed-glyph .avatar')!.closest('[aria-hidden=true]')).map(row => row.textContent)).toEqual([])
  },
}

const LONG_PARENT = 'Đối chiếu công nợ và chuẩn bị biên bản nghiệm thu với toàn bộ khách hàng doanh nghiệp khu vực phía Nam trước khi gửi báo cáo tài chính hợp nhất quý IV năm 2026 cho kiểm toán độc lập và hội đồng quản trị'
const withLongParent = () => update(s => ({ issues: s.issues.map(i => i.id === 'ADV-1' ? { ...i, title: LONG_PARENT } : i) }))

export const IssueLongParent: Story = {
  ...page('/issue/ADV-91', { setup: withLongParent }),
  name: 'A cut parent title is shown in full in a tooltip, by pointer and by keyboard',
  play: async ({ canvasElement }) => {
    const parent = await within(canvasElement).findByRole('button', { name: /^ADV-1/ })
    const title = parent.querySelector('.relchip-title')!
    await expect(title.scrollWidth, 'the title is cut').toBeGreaterThan(title.clientWidth)
    await userEvent.hover(parent)
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent(LONG_PARENT)
    await userEvent.unhover(parent)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    parent.focus()
    await userEvent.tab({ shift: true })
    await userEvent.tab()
    await expect(parent).toHaveFocus()
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent(LONG_PARENT)
  },
}
