import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { addCongVan, addServerDocuments } from './storySetups.ts'
import type { AgentSession } from '../../../../../shared/index.ts'

const meta = {
  title: 'Pages/Document work',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Play = NonNullable<Story['play']>
type Threads = (first: string) => AgentSession[]

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()

const thread = (id: string, title: string, minutes: number, over: Partial<AgentSession> = {}): AgentSession => ({
  id, title, issue: null, document: 'doc-run-1', documents: ['doc-run-1'], project: null, creator: getState().session.me,
  createdAt: ago(minutes + 10), seenAt: ago(minutes), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: id + '-run', state: 'done', startedAt: ago(minutes + 10), endedAt: ago(minutes), agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: id + '-ask', runId: id + '-run', at: ago(minutes + 10), type: 'prompt', body: title },
    { id: id + '-end', runId: id + '-run', at: ago(minutes), type: 'response', body: 'Wrote report.md.' },
  ],
  ...over,
})

function withThreads(threads: Threads, { issue = false } = {}) {
  return () => {
    addServerDocuments()
    const first = getState().issues[0]!.id
    update(s => ({
      agentSessions: [...threads(first), ...s.agentSessions],
      documents: issue ? s.documents.map(d => d.id === 'doc-run-1' ? { ...d, issue: first } : d) : s.documents,
    }))
    return '/document/doc-run-1'
  }
}

const madeFromWork = withThreads(() => [thread('ses-made', 'Write the Q4 revenue report', 60)])
const changedTwice = withThreads(() => [thread('ses-first', 'Write the Q4 revenue report', 300), thread('ses-second', 'Add the kiosk numbers', 20)])
const withIssue = withThreads(() => [], { issue: true })

const withNoWork = withThreads(() => [])
const LONG_ISSUE = 'Draft the client tax alert for every active customer in the north and south regions'
const longTitles = () => {
  const path = withThreads(first => [thread('ses-long', 'Rewrite the Q4 revenue report with the kiosk numbers from every pilot city and the new rent table', 30, { issue: first })])()
  update(s => ({ issues: s.issues.map((i, n) => n === 0 ? { ...i, title: LONG_ISSUE } : i) }))
  return path
}

function Then({ run }: { run: () => Promise<void> }) {
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

const openDetails = async () => {
  for (let i = 0; i < 200; i++) {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button.ws-doc-meta')][0]
    if (button) { button.click(); return }
    await new Promise(ok => setTimeout(ok, 25))
  }
}

const opened = (setup: () => string, name: string, play: Play): Story => {
  const base = page('/documents', { setup })
  return { ...base, name, play, render: (...args: Parameters<typeof base.render>) => <>{base.render(...args)}<Then run={openDetails} /></> }
}

const details = async () => within(await screen.findByRole('dialog', { name: 'Document metadata' }, { timeout: 5000 }))

const threadLinks = (pop: Awaited<ReturnType<typeof details>>) => pop.queryAllByRole('link').filter(a => a.getAttribute('href')?.includes('/workbench/'))

export const DocumentWorkMadeFromWork = opened(madeFromWork, 'Document work, made from Work with no issue', async () => {
  const pop = await details()
  await waitFor(() => expect(threadLinks(pop).map(a => a.textContent)).toEqual([expect.stringContaining('Write the Q4 revenue report')]))
  await expect(threadLinks(pop)[0]!.getAttribute('href')).toContain('/workbench/ses-made')
  await expect(pop.queryByText('Linked issue')).toBeNull()
})

export const DocumentWorkTwoThreads = opened(changedTwice, 'Document work, changed by two threads', async () => {
  const pop = await details()
  await waitFor(() => expect(threadLinks(pop)).toHaveLength(2))
  await expect(threadLinks(pop).map(a => a.getAttribute('href')!.split('/').at(-1))).toEqual(['ses-second', 'ses-first'])
  await waitFor(() => expect(pop.getByText('Chats')).toBeVisible())
})

export const DocumentWorkIssue = opened(withIssue, 'Document work, with an issue', async () => {
  const pop = await details()
  const id = getState().documents.find(d => d.id === 'doc-run-1')!.issue!
  await waitFor(() => expect(pop.getByRole('link', { name: new RegExp(id) })).toHaveAttribute('href', expect.stringContaining('/issue/' + id)))
  await expect(threadLinks(pop)).toHaveLength(0)
})

export const DocumentWorkNone = opened(withNoWork, 'Document work, nothing made or changed it', async () => {
  const pop = await details()
  await waitFor(() => expect(pop.getByText('Last edit by', { selector: '.ws-mp-k' })).toBeVisible())
  await expect(pop.queryByText(/^(Threads?|Linked issues?)$/)).toBeNull()
  await expect(pop.queryAllByRole('link')).toHaveLength(0)
})

export const DocumentWorkLongTitles = opened(longTitles, 'Document work, long titles stay inside the popover', async () => {
  const pop = await details()
  const box = await screen.findByRole('dialog', { name: 'Document metadata' })
  await waitFor(() => expect(threadLinks(pop)).toHaveLength(1))
  const inner = box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight)
  for (const v of box.querySelectorAll('.ws-mp-v')) await expect(v.getBoundingClientRect().right).toBeLessThanOrEqual(inner + 0.5)
  const cut = [...box.querySelectorAll('.ws-mp-list .ws-mp-v :is(b, small)')].filter(t => t.scrollWidth > t.clientWidth).map(t => t.textContent)
  const id = getState().agentSessions.find(t => t.id === 'ses-long')!.issue!
  await expect(cut).toEqual([LONG_ISSUE, expect.stringMatching(/^Rewrite the Q4 revenue report/)])
  await waitFor(() => expect(pop.getByText(id, { selector: 'b' })).toBeVisible())
  await expect(box.getBoundingClientRect().width).toBeLessThanOrEqual(520)
})

export const DocumentWorkOpensThread = opened(madeFromWork, 'Document work, a thread opens in Work', async () => {
  const pop = await details()
  await userEvent.click(await waitFor(() => threadLinks(pop)[0]!))
  await waitFor(() => expect(getRoute().path).toBe('/workbench/ses-made'))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Document metadata' })).toBeNull())
})

const deckFrom = (threads: Threads) => () => {
  addServerDocuments()
  const first = getState().issues[0]!.id
  update(s => ({ agentSessions: [...threads(first), ...s.agentSessions] }))
  return '/document/deck-run-1'
}
const deckThread = (id: string, title: string, minutes: number, over: Partial<AgentSession> = {}) => thread(id, title, minutes, { document: 'deck-run-1', documents: ['deck-run-1'], ...over })
const deckChips = (canvasElement: HTMLElement) => within(canvasElement.querySelector<HTMLElement>('.ws-doc-chips')!)

export const DeckWorkChat: Story = {
  ...page('/documents', { setup: deckFrom(() => [deckThread('ses-deck', 'Make the land review deck', 30)]) }), name: 'Document work, a deck links the Work chat that made it',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    const chat = await deckChips(canvasElement).findByRole('link', { name: /Make the land review deck/ })
    await expect(chat).toHaveAttribute('href', expect.stringContaining('/workbench/ses-deck'))
    await userEvent.click(chat)
    await waitFor(() => expect(getRoute().path).toBe('/workbench/ses-deck'))
  },
}

export const DeckWorkItem: Story = {
  ...page('/documents', { setup: deckFrom(first => [deckThread('ses-deck-issue', 'Make the land review deck', 30, { issue: first })]) }), name: 'Document work, a deck links the work item it came from',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    const id = getState().agentSessions.find(s => s.id === 'ses-deck-issue')!.issue!
    const item = await deckChips(canvasElement).findByRole('link', { name: new RegExp(id) })
    await expect(item).toHaveAttribute('href', expect.stringContaining('/issue/' + id))
    await expect(deckChips(canvasElement).queryByRole('link', { name: /Make the land review deck/ })).toBeNull()
  },
}
const deckInLibrary = () => {
  const path = deckFrom(() => [])()
  update(s => ({
    documents: s.documents.map(d => d.id === 'deck-run-1' ? { ...d, owner: s.session.me, visibility: 'Advisory' } : d),
    library: [{ id: 'lib-land-deck', doc: 'deck-run-1', group: 'Project files' }, ...s.library],
  }))
  return path
}

export const DeckWithoutProject: Story = {
  ...page('/documents', { setup: deckInLibrary }), name: 'Document work, a deck taken out of its project is Restricted',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    await userEvent.click(deckChips(canvasElement).getByRole('button', { name: /Tax alert/ }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'No project' }))
    await deckChips(canvasElement).findByRole('button', { name: 'Add project' })
    navigate('/library')
    const row = await waitFor(() => {
      const found = [...canvasElement.querySelectorAll<HTMLElement>('[role=row]')].find(one => one.textContent.includes('Land review deck'))
      if (!found) throw new Error('The Library does not list the deck yet.')
      return found
    })
    await expect(within(row).getByText('Restricted')).toBeVisible()
  },
}
export const DeckWorkChatStaysPut: Story = {
  ...page('/documents', { setup: deckFrom(() => [
    deckThread('ses-deck-second', 'Check the deck numbers', 30, { document: null }),
    deckThread('ses-deck-first', 'Read the land deck', 120, { document: null }),
  ]) }), name: 'Document work, a new message does not move the deck chat chip',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    await deckChips(canvasElement).findByRole('link', { name: /Read the land deck/ })
    update(s => ({ agentSessions: s.agentSessions.map(t => t.id !== 'ses-deck-first' ? t : { ...t, activities: [...t.activities, { id: 'ses-deck-first-more', at: new Date().toISOString(), type: 'prompt', body: 'One more slide on hiring' }] }) }))
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    await expect(deckChips(canvasElement).queryByRole('link', { name: /Check the deck numbers/ })).toBeNull()
    const chip = await deckChips(canvasElement).findByRole('link', { name: /Read the land deck/ })
    await expect(chip).toHaveAttribute('href', expect.stringContaining('/workbench/ses-deck-first'))
  },
}
const LONG_CHAT = 'Make the land review deck for the regional partners with every quarter of pipeline numbers, the hiring plan, the open risks and the decisions we need from the board'
const sharesRow = (a: Element, b: Element) => Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) < 1
const insideHead = (chip: Element, canvasElement: HTMLElement) => {
  const head = canvasElement.querySelector('.dk-head')!.getBoundingClientRect()
  const box = chip.getBoundingClientRect()
  return box.left >= head.left - 1 && box.right <= head.right + 1
}
async function atWidth(canvasElement: HTMLElement, width: number, check: () => Promise<void>) {
  const was = canvasElement.style.width
  canvasElement.style.width = width + 'px'
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  try { await check() } finally { canvasElement.style.width = was }
}
export const DeckWorkChatLongTitle: Story = {
  ...page('/documents', { setup: deckFrom(() => [deckThread('ses-deck-long', LONG_CHAT, 30)]) }), name: 'Document work, a long Work chat title ends in an ellipsis',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    const chips = deckChips(canvasElement)
    const chip = await chips.findByRole('link', { name: /regional partners/ })
    const project = chips.getByRole('button', { name: /Tax alert/ })
    await expect(sharesRow(chip, project)).toBe(true)
    await expect(chip.getBoundingClientRect().width).toBeLessThanOrEqual(321)
    const cut = chip.querySelector('.ws-chip-cut')!
    await expect(getComputedStyle(cut).textOverflow).toBe('ellipsis')
    await expect(cut.scrollWidth).toBeGreaterThan(cut.clientWidth)
    await expect(chip).not.toHaveAttribute('title')
    await userEvent.hover(chip)
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent(LONG_CHAT)
    await userEvent.unhover(chip)
    await expect(chip.firstElementChild!.getBoundingClientRect().width).toBeGreaterThan(8)
    await expect(insideHead(chip, canvasElement)).toBe(true)
    await atWidth(canvasElement, 768, async () => {
      await expect(canvasElement.querySelector('.dk-head')!.getBoundingClientRect().right).toBeLessThanOrEqual(769)
      await expect(insideHead(chip, canvasElement)).toBe(true)
    })
  },
}

const LONG_PROJECT = 'Northwind partner onboarding and regional pricing review'
const LONG_TEAM = 'Customer success and partner marketing'
const LONG_TEMPLATE = 'Regional partner agreement with pricing schedule and renewal terms'
const longScope = (threads: Threads) => () => {
  const path = deckFrom(threads)()
  update(s => ({
    projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, name: LONG_PROJECT } : p),
    teams: s.teams.map(t => t.id === 'mkt' ? { ...t, name: LONG_TEAM } : t),
  }))
  return path
}
const nextFrame = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
const isCut = (label: Element) => label.scrollWidth > label.clientWidth
const headChips = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll('.dk-head .ws-doc-chips .ws-chip')]
const CHIP_MAX = 320
const headChipsFit = async (canvasElement: HTMLElement, width: number) => {
  await atWidth(canvasElement, width, async () => {
    const chips = headChips(canvasElement)
    await expect(chips.length).toBeGreaterThan(2)
    for (const chip of chips) await expect(insideHead(chip, canvasElement), `${chip.textContent} sits inside the head at ${width}px`).toBe(true)
    for (const name of [LONG_PROJECT, LONG_TEAM]) {
      const chip = chips.find(c => c.textContent.includes(name))!
      const cut = chip.querySelector('.ws-chip-cut')!
      await expect(cut, `${name} has a label that can end in an ellipsis at ${width}px`).not.toBeNull()
      await expect(getComputedStyle(cut).textOverflow, `${name} ends in an ellipsis at ${width}px`).toBe('ellipsis')
      if (!isCut(cut)) continue
      const row = chip.closest('.ws-doc-chips')!, style = getComputedStyle(row)
      const widest = Math.min(CHIP_MAX, row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
      await expect(Math.round(Math.abs(chip.getBoundingClientRect().width - widest)), `${name} is cut at ${width}px only once it is as wide as a chip can be`).toBeLessThanOrEqual(1)
    }
  })
}
const tabFrom = async (start: HTMLElement, target: Element) => {
  start.focus()
  for (let i = 0; i < 6 && document.activeElement !== target; i++) await userEvent.tab()
  await expect(document.activeElement).toBe(target)
}

export const DeckHeadLongScopeAt320: Story = {
  ...page('/documents', { setup: longScope(first => [deckThread('ses-deck-scope', 'Make the land review deck', 30, { issue: first })]) }), name: 'Document work, a deck head with a long project and team fits at 320 and 390',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.dk-head .ws-doc-chips')).not.toBeNull())
    await headChipsFit(canvasElement, 390)
    await headChipsFit(canvasElement, 320)
  },
}

export const DeckHeadCutChipNamesItself: Story = {
  ...page('/documents', { setup: longScope(first => [deckThread('ses-deck-scope', 'Make the land review deck', 30, { issue: first })]) }), name: 'Document work, a cut deck chip names itself in a tooltip',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.dk-head .ws-doc-chips')).not.toBeNull())
    await atWidth(canvasElement, 320, async () => {
      const chips = deckChips(canvasElement)
      const project = chips.getByRole('button', { name: new RegExp(LONG_PROJECT) })
      const team = chips.getByRole('button', { name: new RegExp(LONG_TEAM) })
      await waitFor(() => expect(isCut(project.querySelector('.ws-chip-cut')!)).toBe(true))
      await userEvent.hover(project)
      await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent(LONG_PROJECT)
      await userEvent.unhover(project)
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
      await tabFrom(project, team)
      await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent(LONG_TEAM)
      team.blur()
    })
  },
}

export const DeckHeadWholeChipNoTooltip: Story = {
  ...page('/documents', { setup: deckFrom(first => [deckThread('ses-deck-whole', 'Make the land review deck', 30, { issue: first })]) }), name: 'Document work, a whole deck chip shows no tooltip at 1440',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.dk-head .ws-doc-chips')).not.toBeNull())
    await atWidth(canvasElement, 1440, async () => {
      for (const chip of headChips(canvasElement)) {
        const label = chip.querySelector('.ws-chip-cut')
        if (label) await expect(isCut(label), `${chip.textContent} is whole at 1440px`).toBe(false)
      }
      const project = deckChips(canvasElement).getByRole('button', { name: /Tax alert/ })
      await tabFrom(canvasElement.querySelector<HTMLElement>('.dk-title')!, project)
      await nextFrame()
      await expect(screen.queryByRole('tooltip')).toBeNull()
      project.blur()
    })
  },
}

const congVanTemplate = () => {
  const { template } = getState().documents.find(d => d.id === 'cong-van-gia-han')!
  return getState().documentTemplates.find(t => t.id === template)!
}
const tipLines = async () => (await screen.findByRole('tooltip', {}, { timeout: 2000 })).innerText.split('\n').map(line => line.trim()).filter(Boolean)
const templateChip = (canvasElement: HTMLElement) => waitFor(() => { const found = canvasElement.querySelector('.ws-tchip'); expect(found).not.toBeNull(); return found! })

export const ReportTemplateChipWholeShowsStandard: Story = {
  ...page('/documents', { setup: () => { addCongVan(); return '/document/cong-van-gia-han' } }),
  name: 'Document work, a whole template chip on a report names its standard in a tooltip at 1440',
  play: async ({ canvasElement }) => {
    const chip = await templateChip(canvasElement)
    await atWidth(canvasElement, 1440, async () => {
      await expect(isCut(chip.querySelector('.ws-chip-cut')!), 'the template name is whole at 1440px').toBe(false)
      await expect(chip).not.toHaveAttribute('title')
      await userEvent.hover(chip)
      await expect(await tipLines()).toEqual([congVanTemplate().standard])
      await userEvent.unhover(chip)
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    })
  },
}

export const ReportTemplateChipAt320: Story = {
  ...page('/documents', {
    setup: () => {
      addCongVan()
      const { template } = getState().documents.find(d => d.id === 'cong-van-gia-han')!
      update(s => ({ documentTemplates: s.documentTemplates.map(t => t.id === template ? { ...t, name: LONG_TEMPLATE } : t) }))
      return '/document/cong-van-gia-han'
    },
  }), name: 'Document work, a long template chip on a report ends in an ellipsis at 320',
  play: async ({ canvasElement }) => {
    const chip = await templateChip(canvasElement)
    await atWidth(canvasElement, 320, async () => {
      const col = canvasElement.querySelector('.ws-doc-col')!.getBoundingClientRect()
      const box = chip.getBoundingClientRect()
      await expect(box.left >= col.left - 1 && box.right <= col.right + 1, 'the template chip sits inside the column at 320px').toBe(true)
      const cut = chip.querySelector('.ws-chip-cut')!
      await expect(cut, 'the template name can end in an ellipsis').not.toBeNull()
      await expect(getComputedStyle(cut).textOverflow).toBe('ellipsis')
      await waitFor(() => expect(isCut(cut)).toBe(true))
      await expect(chip).not.toHaveAttribute('title')
      await userEvent.hover(chip)
      await expect(await tipLines(), 'the name, then the standard, on two lines').toEqual([LONG_TEMPLATE, congVanTemplate().standard])
    })
  },
}

const colourOf = (value: string) => {
  const probe = document.createElement('span')
  probe.style.color = value
  document.body.append(probe)
  const colour = getComputedStyle(probe).color
  probe.remove()
  return colour
}

export const ReportTemplateTipMutesStandard: Story = {
  ...page('/documents', {
    setup: () => {
      addCongVan()
      const { template } = getState().documents.find(d => d.id === 'cong-van-gia-han')!
      update(s => ({ documentTemplates: s.documentTemplates.map(t => t.id === template ? { ...t, name: LONG_TEMPLATE } : t) }))
      return '/document/cong-van-gia-han'
    },
  }), name: 'Document work, a cut template chip tooltip shows the standard in muted text under the name',
  play: async ({ canvasElement }) => {
    const chip = await templateChip(canvasElement)
    await waitFor(() => expect(isCut(chip.querySelector('.ws-chip-cut')!)).toBe(true))
    await userEvent.hover(chip)
    const tip = await screen.findByRole('tooltip', {}, { timeout: 2000 })
    const { standard } = congVanTemplate()
    const second = [...tip.querySelectorAll('*')].find(el => el.textContent.trim() === standard)
    await expect(second, 'the standard sits in its own element').toBeTruthy()
    const first = second!.parentElement!
    const muted = colourOf('var(--muted)')
    await expect(getComputedStyle(second!).color, 'the standard line is muted').toBe(muted)
    await expect(getComputedStyle(first).color, 'the name line is not muted').not.toBe(muted)
  },
}
