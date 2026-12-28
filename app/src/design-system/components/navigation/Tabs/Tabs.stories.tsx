import { useLayoutEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, userEvent, within } from 'storybook/test'
import { Tabs, type TabItem, type TabsVariant } from './Tabs.tsx'
import { Stack } from '../../primitives/Stack/Stack.tsx'
import { Text } from '../../primitives/Text/Text.tsx'
import { settled } from '../../../testing/motion.ts'

const TABS = [{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active', count: 4 }, { id: 'backlog', label: 'Backlog' }] as const satisfies readonly TabItem[]

const meta = {
  title: 'Molecules/Navigation/Tabs',
  id: 'components-navigation-tabs',
  component: Tabs,
  args: { tabs: TABS, value: 'all', label: 'Issues', variant: 'default', onChange: fn() },
  argTypes: {
    variant: { control: 'inline-radio', options: ['default', 'compact', 'sidebar', 'line'] },
    value: { control: 'select', options: TABS.map(tab => tab.id) },
    label: { description: 'Accessible name of this set of tabs.' },
    panelId: { description: 'Connect each tab to a shared results panel.' },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    return <Tabs {...args} onChange={v => { updateArgs({ value: v }); args.onChange!(v) }} />
  },
} satisfies Meta<typeof Tabs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Compact: Story = { args: { variant: 'compact' } }
export const Sidebar: Story = { args: { variant: 'sidebar' } }
export const Line: Story = { args: { variant: 'line' } }
export const SwitchTab: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('tab', { name: /Active/ }))
    await waitFor(() => expect(c.getByRole('tab', { name: /Active/ })).toHaveAttribute('aria-selected', 'true'))
    await expect(args.onChange).toHaveBeenCalledWith('active')
  },
}

export const Keyboard: Story = {
  args: { label: 'Issues', tabs: [TABS[0], { ...TABS[1], disabled: true }, TABS[2]] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const first = c.getByRole('tab', { name: 'All issues' })
    const last = c.getByRole('tab', { name: 'Backlog' })
    first.focus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(last).toHaveFocus()
    await waitFor(() => expect(last).toHaveAttribute('aria-selected', 'true'))
    await userEvent.keyboard('{ArrowRight}')
    await expect(first).toHaveFocus()
    await userEvent.keyboard('{End}')
    await expect(last).toHaveFocus()
    await userEvent.keyboard('{Home}')
    await expect(first).toHaveFocus()
    await expect(args.onChange).not.toHaveBeenCalledWith('active')
  },
}

const VARIANTS: readonly { variant: TabsVariant; name: string }[] = [
  { variant: 'default', name: 'Default' }, { variant: 'compact', name: 'Compact' }, { variant: 'sidebar', name: 'Sidebar' }, { variant: 'line', name: 'Line' },
]
const LOOKS = [{ id: 'rest', label: 'At rest' }, { id: 'hovered', label: 'Hovered' }, { id: 'selected', label: 'Selected' }] as const satisfies readonly TabItem[]
const BOTH = [{ id: 'both', label: 'Selected and hovered' }] as const satisfies readonly TabItem[]

function TabLooks({ look }: { look?: string }) {
  useLayoutEffect(() => {
    if (!look) return
    document.documentElement.dataset['look'] = look
    return () => { delete document.documentElement.dataset['look'] }
  }, [look])
  return (
    <Stack gap={5}>
      {VARIANTS.map(({ variant, name }) => (
        <Stack key={variant} gap={2} align="start">
          <Text size="xs" tone="muted">{name}</Text>
          <Tabs variant={variant} label={`${name} tabs`} tabs={LOOKS} value="selected" />
          <Tabs variant={variant} label={`${name} tab, selected and hovered`} tabs={BOTH} value="both" />
        </Stack>
      ))}
    </Stack>
  )
}

interface HoverRule {
  rule: CSSStyleRule
  media: string
  groups: readonly CSSMediaRule[]
}

const HOVERED = '[data-hovered]'
const EITHER = `:is(:hover, ${HOVERED})`
const HOVER_ONLY = /^\(hover: ?hover\)$/
const written = new WeakMap<CSSMediaRule, string>()
const condition = (rule: CSSMediaRule) => written.get(rule) ?? rule.media.mediaText

function hoverRules(rules: CSSRuleList, groups: readonly CSSMediaRule[] = []): HoverRule[] {
  return [...rules].flatMap(rule => {
    if (rule instanceof CSSStyleRule) return /^\.tabs?[.[: ]/.test(rule.selectorText) && rule.selectorText.includes(':hover') ? [{ rule, groups, media: groups.map(condition).join(' ') }] : []
    if (rule instanceof CSSMediaRule) return hoverRules(rule.cssRules, [...groups, rule])
    return rule instanceof CSSGroupingRule ? hoverRules(rule.cssRules, groups) : []
  })
}

async function paintHover(canvasElement: HTMLElement) {
  const found = [...document.styleSheets].flatMap(sheet => {
    try { return hoverRules(sheet.cssRules) } catch { return [] }
  })
  for (const { rule, groups } of found) {
    for (const group of groups) {
      if (!HOVER_ONLY.test(condition(group))) continue
      written.set(group, condition(group))
      group.media.mediaText = 'all'
    }
    if (!rule.selectorText.includes(HOVERED)) rule.selectorText = rule.selectorText.replaceAll(':hover', EITHER)
  }
  for (const tab of within(canvasElement).getAllByRole('tab', { name: /hovered/i })) tab.dataset['hovered'] = ''
  await settled(canvasElement, { subtree: true })
  return found
}

const looks = (look?: string): Story => ({
  parameters: { controls: { disable: true } },
  render: () => <TabLooks {...(look && { look })} />,
})

export const HoverLooks: Story = {
  ...looks(),
  name: 'Every variant at rest, hovered, selected, and selected and hovered',
  play: async ({ canvasElement }) => { await paintHover(canvasElement) },
}
export const HoverLooksDark: Story = { ...HoverLooks, name: 'Every variant at rest, hovered, selected, and selected and hovered, dark', globals: { theme: 'dark' } }
export const HoverLooksFactoryDark: Story = { ...HoverLooks, ...looks('factory'), name: 'Every variant at rest, hovered, selected, and selected and hovered, dark Factory', globals: { theme: 'dark' } }

const channels = (color: string) => color.match(/-?[\d.]+/g)!.slice(0, 3).map(part => Number(part) * (color.startsWith('color(') ? 255 : 1))
const apart = (a: string, b: string) => Math.hypot(...channels(a).map((value, i) => value - channels(b)[i]!))

export const HoverIsNotSelected: Story = {
  ...looks(),
  name: 'A hovered tab never looks selected, and only a pointer that can hover leaves a hover',
  play: async ({ canvasElement }) => {
    const found = await paintHover(canvasElement)
    await expect(found.length, 'the hover rules of the tabs are loaded').toBeGreaterThan(0)
    for (const { rule, media } of found) await expect(media, rule.selectorText + ' holds only where the pointer can hover').toMatch(/\(hover: ?hover\)/)
    const c = within(canvasElement)
    for (const { variant, name } of VARIANTS) {
      const tabs = within(c.getByRole('tablist', { name: `${name} tabs` }))
      const look = (tab: HTMLElement) => {
        const { color, backgroundColor, boxShadow } = getComputedStyle(tab)
        return { color, backgroundColor, boxShadow }
      }
      const rest = look(tabs.getByRole('tab', { name: 'At rest' }))
      const hovered = look(tabs.getByRole('tab', { name: 'Hovered' }))
      const selected = look(tabs.getByRole('tab', { name: 'Selected' }))
      const both = look(within(c.getByRole('tablist', { name: `${name} tab, selected and hovered` })).getByRole('tab'))
      await expect(hovered.color, `${name}: a hovered tab keeps its text colour`).toBe(rest.color)
      await expect(hovered.color, `${name}: the selected tab has a text colour of its own`).not.toBe(selected.color)
      await expect(hovered.backgroundColor, `${name}: a hovered tab shows a fill`).not.toBe(rest.backgroundColor)
      await expect(both, `${name}: hovering the selected tab changes nothing`).toEqual(selected)
      if (variant === 'default' || variant === 'sidebar') {
        await expect(apart(hovered.backgroundColor, selected.backgroundColor), `${name}: the hovered fill ${hovered.backgroundColor} is well apart from the selected fill ${selected.backgroundColor}`).toBeGreaterThan(12)
      }
    }
  },
}
export const HoverIsNotSelectedDark: Story = { ...HoverIsNotSelected, name: 'A hovered tab never looks selected, dark', globals: { theme: 'dark' } }
