import { useEffect, useState } from 'react'
import { Icon } from '../icons/Icon.jsx'
import { icons } from '../icons/icons.js'
import { toast } from '../overlays/OverlayHost/OverlayHost.jsx'
import './Specimens.css'

// Foundation specimens, shared by the design system page and Storybook so both show the same source of truth.

// grouped as the glossary names them
export const COLORS = [
  ['Accent', ['--accent', '--accent-hover', '--accent-tint', '--selected']],
  ['Text roles', ['--heading', '--body', '--muted', '--caption', '--ink']],
  ['Surfaces', ['--shell', '--panel', '--raised']],
  ['Lines', ['--rule', '--separator', '--field', '--hairline']],
  ['Interaction states', ['--hover-row', '--hover-control', '--hover-raised', '--row-highlight', '--press', '--pressed', '--current']],
  ['Signals', ['--review', '--email', '--pending', '--error', '--destructive', '--status']],
]
export const TYPE = [
  ['Document title', 32, 600, 'Q1 launch brief'], ['Page title', 24, 600, 'Minh Corp'], ['Section', 15, 600, 'No issues yet'],
  ['Body', 13, 500, 'Draft the Q1 launch email'], ['Body light', 13, 400, 'Legan drafts the first step.'],
  ['Caption', 12, 500, 'Updated Jan 12 by Lan'], ['Key', 11, 500, '⌘ K'],
]
export const SPACING = [
  ['Panel gutter', 8, 'Tabs, tools, lists and the New button share one 8px edge inside the panel'],
  ['Title inset', 18, 'Title text lines up with the first tab label'],
  ['Header', 44, 'Panel header height'], ['Toolbar', 44, 'Tabs and tools row'],
  ['Group head', 36, 'Then 2px to the first row, 2px before the next group'], ['Row', 44, 'List rows, documents, members'],
  ['Nav item', 28, 'Sidebar rows, 1px apart'], ['Control', 28, 'Buttons, tabs and icon buttons'],
]
export const RADII = [['--r-item', 'Item 8'], ['--r-card', 'Card 10'], ['--r-panel', 'Panel 12'], ['--r-menu', 'Menu 12'], ['--r-dialog', 'Dialog 21']]
export const SHADOWS = [['--shadow-control', 'Control'], ['--shadow-menu', 'Menu and tooltip'], ['--shadow-dialog', 'Dialog']]
export const EASES = [
  ['--ease-quad-out', 'Hover, fade, micro-interactions', '100 to 150ms'],
  ['--ease-cubic-out', 'Diff sidebar and compact panels', '150ms'],
  ['--ease-out', 'Enter, exit, press, sliding pills', '160 to 250ms'],
  ['--ease-quart-out', 'Card, popover and FLIP reorder settle', '200ms'],
  ['--ease-expo-out', 'Command menu and dialogs', '220ms'],
  ['--ease-list-shift', 'List row insertion and sibling FLIP shift', '300ms'],
  ['--ease-cubic-in-out', 'Toggle, tab glide, reorder', '200ms'],
  ['--ease-in-out', 'Moving on screen (board drop)', '260ms'],
  ['--ease-drawer', 'Panels and drawers', '320ms'],
  ['--ease-spring-gentle', 'Sheets and smooth settle', '280ms'],
]
export const DURATIONS = [
  ['--speed-highlight-in', 0, 'Hover-in on rows, nav items, menus and buttons'],
  ['--duration-instant', 80, 'Tooltip and toolbar fade'],
  ['--duration-fast', 100, 'Micro hover and opacity fade'],
  ['--speed-highlight-out', 150, 'Hover-out decay after pointer leaves'],
  ['--duration-base', 150, 'Buttons, rows, borders and fills'],
  ['--duration-medium', 200, 'Popovers, cards, sliding pills and FLIP'],
  ['--duration-slow', 250, 'Dialogs, toasts and drops'],
  ['--duration-drawer', 320, 'Sidebars, peek and drawers'],
]

const copy = text => { navigator.clipboard?.writeText(text); toast('Copied ' + text) }

export function Swatch({ token }) {
  const [value, setValue] = useState('')
  useEffect(() => { setValue(getComputedStyle(document.documentElement).getPropertyValue(token).trim()) }, [token])
  return (
    <button className="spec-swatch" onClick={() => copy(`var(${token})`)}>
      <span className="spec-color" style={{ background: `var(${token})` }} />
      <b>{token}</b><small>{value}</small>
    </button>
  )
}
export const ColorGroup = ({ tokens }) => <div className="spec-swatches">{tokens.map(t => <Swatch key={t} token={t} />)}</div>

export const TypeScale = () => (
  <div>{TYPE.map(([name, size, weight, sample]) => (
    <div key={name} className="spec-type"><span className="spec-meta">{name}<small>{size} / {weight}</small></span><span style={{ fontSize: size, fontWeight: weight, letterSpacing: size >= 24 ? '-.015em' : undefined }}>{sample}</span></div>
  ))}</div>
)

export const SpacingTable = () => (
  <div>{SPACING.map(([name, v, note]) => (
    <div key={name} className="spec-spacing"><b>{name}</b><span className="spec-bar" style={{ width: v * 3 }} /><code>{v}px</code><small>{note}</small></div>
  ))}</div>
)

export const Radii = () => <div className="spec-shapes">{RADII.map(([t, l]) => <div key={t} className="spec-shape" style={{ borderRadius: `var(${t})` }}><small>{l}</small></div>)}</div>
export const Shadows = () => <div className="spec-shapes">{SHADOWS.map(([t, l]) => <div key={t} className="spec-shape raised" style={{ boxShadow: `var(${t})` }}><small>{l}</small></div>)}</div>

export function Ease({ token, use, time }) {
  const [on, setOn] = useState(false)
  return (
    <button className="spec-ease" onClick={() => setOn(o => !o)}>
      <span className="spec-track"><i style={{ transform: on ? 'translateX(196px)' : 'none', transitionTimingFunction: `var(${token})` }} /></span>
      <b>{token}</b><small>{use} · {time}</small>
    </button>
  )
}
export const Easings = () => <div>{EASES.map(e => <Ease key={e[0]} token={e[0]} use={e[1]} time={e[2]} />)}</div>
export const DurationTokens = () => (
  <div>{DURATIONS.map(([token, ms, note]) => (
    <div key={token} className="spec-spacing"><b>{token}</b><span className="spec-bar" style={{ width: Math.round(ms * 0.65) }} /><code>{ms}ms</code><small>{note}</small></div>
  ))}</div>
)

export const IconGrid = () => (
  <div className="spec-icons">{Object.keys(icons).map(n => (
    <button key={n} className="spec-icon" onClick={() => copy(n)}><Icon name={n} /><small>{n}</small></button>
  ))}</div>
)
