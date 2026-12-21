import type { Meta, StoryContext, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.jsx'
import { update } from '../../../lib/store.ts'

export default {
  title: 'Pages/Composer foot chips',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const LONG_PROJECT = 'Quarterly field research for the northern distribution partners'
const longProject = () => update(s => {
  const first = s.projects[0]!
  return { projects: s.projects.map(p => p.id === first.id ? { ...p, name: LONG_PROJECT } : p), workDraft: { project: first.id } }
})

export const ComposerFootChips: Story = { ...page('/workbench'), name: 'Composer foot chips' }
export const ComposerFootChipsLong: Story = { ...page('/workbench', { setup: longProject }), name: 'Composer foot chips, a long project name' }

const SHORT = 'pages--composer-foot-chips'
const LONG = 'pages--composer-foot-chips-long'
const box = (el: Element) => el.getBoundingClientRect()
const textRight = (el: Element) => {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  return Math.min(range.getBoundingClientRect().right, box(el).right)
}
const px = (el: Element, name: 'borderRightWidth' | 'paddingRight' | 'borderLeftWidth' | 'paddingLeft' | 'columnGap') => parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el)[name]) || 0
const chipsOf = (doc: Document) => [...doc.querySelectorAll('.as-hero-composer .composer-left .as-model')]
const nameOf = (chip: Element) => chip.getAttribute('aria-label')!.split(':')[0]
const ready = (found: Document) => chipsOf(found).length === 2 && !!found.querySelector('.as-hero-composer .composer-send')

const caretGaps = (chips: Element[]) => chips.map(chip => {
  const label = chip.querySelector('.as-model-name')!
  const caret = chip.querySelector('.as-model-caret')!
  return { chip: nameOf(chip), gap: +(box(caret).left - textRight(label)).toFixed(1) }
})
const slack = (chips: Element[]) => chips.map(chip => {
  const caret = chip.querySelector('.as-model-caret')!
  const lead = chip.firstElementChild!
  const end = box(chip).right - px(chip, 'borderRightWidth') - px(chip, 'paddingRight') - box(caret).right
  const start = box(lead).left - box(chip).left - px(chip, 'borderLeftWidth') - px(chip, 'paddingLeft')
  return { chip: nameOf(chip), slack: +(end + start).toFixed(1) }
})
const mid = (el: Element) => { const r = box(el); return (r.top + r.bottom) / 2 }

const footAt = (width: number, id: string) => async ({ canvasElement }: StoryContext) => {
  const { doc }: { doc: Document } = await frameReady(canvasElement, id, ready)
  const chips = chipsOf(doc)
  const foot = doc.querySelector('.as-hero-composer .composer-foot')!
  const card = doc.querySelector('.as-hero-composer .composer-card')!
  const right = doc.querySelector('.as-hero-composer .composer-right')!
  const send = doc.querySelector('.as-hero-composer .composer-send')!
  const where = 'at ' + width + 'px, the foot is ' + box(foot).width.toFixed(1) + 'px wide with chips ' + chips.map(c => nameOf(c) + ' ' + box(c).width.toFixed(1) + 'px').join(', ')
  await expect(caretGaps(chips).filter(c => c.gap > 8), 'every chevron sits within 8px of its label, ' + where).toEqual([])
  await expect(slack(chips).filter(c => c.slack > 1), 'no chip is wider than its content, ' + where).toEqual([])
  await expect(box(send).right, 'send stays inside the card, ' + where).toBeLessThanOrEqual(box(card).right + 0.5)
  for (const chip of chips) await expect(box(chip).right, nameOf(chip) + ' stays inside the card, ' + where).toBeLessThanOrEqual(box(card).right + 0.5)
  const gap = px(foot, 'columnGap')
  const inner = px(chips[0]!.parentElement!, 'columnGap')
  const needed = chips.reduce((sum, c) => sum + box(c).width, 0) + inner * (chips.length - 1) + gap + box(right).width
  const fits = needed <= box(foot).width + 0.5
  if (fits) {
    const off = [...chips, send].map(el => +(mid(el) - mid(chips[0]!)).toFixed(1)).filter(d => Math.abs(d) > 1)
    await expect(off, 'everything fits in ' + needed.toFixed(1) + 'px, so the foot is one row, ' + where).toEqual([])
  } else {
    const last = chips[chips.length - 1]!
    await expect(Math.abs(box(chips[0]!).left - box(foot).left), 'wrapped chips start at the left edge, ' + where).toBeLessThanOrEqual(1)
    await expect(Math.abs(mid(send) - mid(last)), 'send sits on the last row of chips, ' + where).toBeLessThanOrEqual(1)
    await expect(box(send).left, 'send sits right of the last chip, ' + where).toBeGreaterThan(box(last).right)
  }
  return { doc, chips, card, where }
}

const shortAt = (width: number): Story => ({
  ...inFrame(SHORT, width, 'Composer foot at ' + width + 'px'),
  name: 'The composer foot at ' + width + 'px keeps each chip at its content width',
  play: async context => { await footAt(width, SHORT)(context) },
})

const longAt = (width: number): Story => ({
  ...inFrame(LONG, width, 'Composer foot with a long project at ' + width + 'px'),
  name: 'A long project name at ' + width + 'px is cut with a tooltip and the foot stays in the card',
  play: async context => {
    const { doc, chips, where } = await footAt(width, LONG)(context)
    const chip = chips.find(c => nameOf(c) === 'Project')!
    const label = chip.querySelector('.as-model-name')!
    const cut = label.scrollWidth > label.clientWidth + 1
    const probe = doc.createElement('span')
    probe.style.cssText = 'display:inline-block;width:12ch'
    label.append(probe)
    const twelve = box(probe).width
    probe.remove()
    await expect(box(label).width, 'the project name keeps at least 12ch (' + twelve.toFixed(1) + 'px) or its whole name, ' + where).toBeGreaterThanOrEqual(Math.min(label.scrollWidth, twelve) - 1)
    await userEvent.hover(chip)
    if (cut) {
      await waitFor(() => expect(within(doc.body).getByRole('tooltip')).toHaveTextContent(LONG_PROJECT), { timeout: 3000 })
    } else {
      await new Promise(done => setTimeout(done, 900))
      await expect(within(doc.body).queryByRole('tooltip'), 'a whole name shows no tooltip').toBeNull()
    }
    await userEvent.unhover(chip)
    if (width <= 320) await expect(cut, 'at ' + width + 'px the long name is cut, ' + where).toBe(true)
  },
})

export const ComposerFootAt320 = shortAt(320)
export const ComposerFootAt390 = shortAt(390)
export const ComposerFootLongAt320 = longAt(320)
export const ComposerFootLongAt390 = longAt(390)

const noModel = () => update(s => ({ computers: [], computer: { ...s.computer, models: {} } }))
export const ComposerFootChipsAgent: Story = { ...page('/workbench', { setup: noModel }), name: 'Composer foot chips, Code naming the agent' }
const AGENT = 'pages--composer-foot-chips-agent'

const agentAt = (width: number): Story => ({
  ...inFrame(AGENT, width, 'Composer foot naming the agent at ' + width + 'px'),
  name: 'The agent name "Claude Code" at ' + width + 'px shows whole, and the chips wrap whole when they do not fit',
  play: async context => {
    const { doc }: { doc: Document } = await frameReady(context.canvasElement, AGENT, (found: Document) => ready(found) && !!within(found.body).queryByRole('radio', { name: 'Code' }))
    await userEvent.click(within(doc.body).getByRole('radio', { name: 'Code' }))
    await waitFor(() => expect(chipsOf(doc)[0]!.querySelector('.as-model-name')!.textContent).toBe('Claude Code'))
    const { chips, where } = await footAt(width, AGENT)(context)
    const label = chips[0]!.querySelector('.as-model-name')!
    await expect(label.scrollWidth, 'Claude Code shows whole, ' + where).toBeLessThanOrEqual(label.clientWidth)
  },
})

export const ComposerFootAgentAt390 = agentAt(390)
export const ComposerFootAgentAt320 = agentAt(320)
