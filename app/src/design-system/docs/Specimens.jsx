import { useState } from 'react'
import { Icon } from '../icons/Icon.jsx'
import { icons } from '../icons/icons.js'
import { Field } from '../components/forms/Field/Field.jsx'
import { Input } from '../components/forms/Input/Input.jsx'
import { Select } from '../components/forms/Select/Select.jsx'
import { Button } from '../components/actions/Button/Button.jsx'
import { contrastRatio, MIN_TEXT_CONTRAST, textSurfaces } from '../tokens/contrast.js'
import { PrefixInput } from '../components/forms/PrefixInput/PrefixInput.jsx'
import { Text } from '../components/primitives/Text/Text.jsx'
import { Inline, Stack, SPACING, spacingToken } from '../components/primitives/Stack/Stack.jsx'
import { copyWithToast } from '../overlays/OverlayHost/OverlayHost.jsx'
import { curves, durations, durationNames, useTokenValues } from './tokenValues.js'
import './Specimens.css'

// The specimen describes when to use a token. Its value always comes from the theme.
export const COLORS = [
  ['Accent', ['--accent', '--accent-hover', '--accent-text', '--accent-tint', '--selected', '--on-accent']],
  ['Text', ['--heading', '--body', '--muted', '--caption', '--ink', '--on-fill', '--on-bright', '--on-signal', '--error-text']],
  ['Surfaces', ['--shell', '--panel', '--raised', '--scrim']],
  ['Lines', ['--rule', '--separator', '--field', '--hairline', '--control-off', '--tree-line', '--key-edge', '--idle']],
  ['Interaction', ['--hover-row', '--hover-control', '--hover-raised', '--row-highlight', '--press', '--pressed', '--current', '--selection-bg']],
  ['Signals', ['--review', '--email', '--pending', '--error', '--destructive', '--destructive-hover', '--status', '--favorite', '--warning-text', '--warning-tint', '--external-avatar', '--status-todo', '--status-backlog', '--skipped']],
  ['Charts', ['--chart-mid', '--chart-low', '--chart-neutral']],
]
const type = [
  ['3xl', 'semibold', 'Display', 'Minh Corp'],
  ['2xl', 'semibold', 'Document or issue title', 'Q1 launch brief'],
  ['xl', 'semibold', 'Dialog title', 'Create a team'],
  ['editor-heading', 'semibold', 'Editor heading', 'Before sending', 'editor-heading'],
  ['lg', 'semibold', 'Section', 'No issues yet'],
  ['lg', 'normal', 'Reading', 'Review the changes before sending.'],
  ['md', 'regular', 'Supporting text', 'Legan drafts the first step.'],
  ['sm', 'medium', 'Page or row title', 'Draft the Q1 launch email'],
  ['sm', 'normal', 'Menu item', 'Change status'],
  ['sm', 'normal', 'Issue ID', 'MKT-126', 'id'],
  ['xs', 'normal', 'Caption', 'Updated Jan 12 by Lan'],
  ['2xs', 'medium', 'Small label', 'New'],
]
const spacingSteps = SPACING.map(step => [spacingToken(step), `gap={${step}} padding={${step}}`])
const spacingNames = spacingSteps.map(([name]) => name)
const sizes = [
  ['--panel-gutter', 'Shared edge for tabs, controls and lists'],
  ['--panel-title-inset', 'Align the title with the first tab label'],
  ['--panel-header-height', 'Panel header'],
  ['--toolbar-height', 'One line of tabs and actions'],
  ['--group-height', 'Group heading'],
  ['--row-height', 'List and table rows'],
  ['--row-indent', 'One level of nesting'],
  ['--rail-width', 'Workspace navigation'],
  ['--menu-item-height', 'Menu options'],
  ['--control-sm', 'Compact controls'],
  ['--control-md', 'Buttons and tabs'],
  ['--control-lg', 'Large controls'],
  ['--control-touch', 'Tall fields'],
]
const radii = [
  ['--r-xs', 'Extra small'], ['--r-sm', 'Small'], ['--r-md', 'Medium'], ['--r-item', 'Item'],
  ['--r-card', 'Card'], ['--r-panel', 'Panel'], ['--r-menu', 'Menu'], ['--r-dialog', 'Dialog'], ['--r-pill', 'Pill'],
]
const shadows = [
  ['--shadow-knob', 'Switch'], ['--shadow-control', 'Control'], ['--shadow-tile', 'Tile'],
  ['--shadow-card', 'Card'], ['--shadow-card-hover', 'Card hover'], ['--shadow-float', 'Floating item'], ['--shadow-menu', 'Menu'], ['--shadow-dialog', 'Dialog'],
]
const typeNames = type.flatMap(([size, weight]) => ['--text-' + size, '--weight-' + weight])
const sizeNames = sizes.map(([name]) => name)
const radiusNames = radii.map(([name]) => name)
const variable = token => `var(${token})`
function CopySample({ value, className, children }) {
  return (
    <button type="button" className={className} onClick={() => copyWithToast(value, 'Copied ' + value)}>
      <span className="sr-only">Copy </span>{children}
    </button>
  )
}

export function Specimen({ title, children }) {
  return (
    <Stack as="section" className="spec-box" padding={4} gap={3}>
      {title && <Text as="h2" size="sm" weight="semibold" tone="heading">{title}</Text>}
      {children}
    </Stack>
  )
}

export function ColorGroup({ tokens }) {
  const values = useTokenValues(tokens)
  return (
    <div className="spec-swatches">
      {tokens.map(token => (
        <CopySample key={token} className="spec-swatch" value={variable(token)}>
          <span className="spec-color" style={{ background: variable(token) }} />
          <b>{token}</b><small>{values[token]}</small>
        </CopySample>
      ))}
    </div>
  )
}

const textRoles = Object.keys(textSurfaces)
const backgroundRoles = [...new Set(Object.values(textSurfaces).flat())]
const contrastRoles = [...textRoles, ...backgroundRoles]

export function ContrastPicker() {
  const [text, setText] = useState('--body')
  const [background, setBackground] = useState('--panel')
  const values = useTokenValues(contrastRoles)
  const ratio = contrastRatio(values[text], values[background])
  const passes = ratio != null && ratio >= MIN_TEXT_CONTRAST
  const suggested = textRoles.filter(role => textSurfaces[role].includes(background))
  const styleFor = token => ({ background: variable(token) })
  const options = roles => roles.map(role => ({
    value: role, label: role, iconNode: <span className="spec-token-dot" style={styleFor(role)} />,
  }))
  return (
    <Stack gap={4}>
      <div className="spec-pair">
        <Field label="Text">
          <Select ariaLabel="Text" options={options(textRoles)} value={text} onChange={setText} variant="field" />
        </Field>
        <Field label="Background">
          <Select ariaLabel="Background" options={options(backgroundRoles)} value={background} onChange={setBackground} variant="field" />
        </Field>
      </div>
      <Stack gap={2} align="center" justify="center" className="spec-preview"
        style={{ ...styleFor(background), color: variable(text) }}>
        <Text size="2xl" weight="semibold" tone="inherit">Draft the Q1 launch email</Text>
        <Text tone="inherit">MKT-84 updated yesterday by Lan</Text>
      </Stack>
      <Inline justify="between" wrap>
        <Inline gap={2} role="status" aria-live="polite">
          <Text size="xl" weight="semibold" tabular tone="heading">{ratio == null ? '…' : ratio.toFixed(2) + ':1'}</Text>
          <Text weight="medium" tone={passes ? 'accent' : 'error'}>
            {ratio != null && (passes ? 'Passes for body text' : 'Too low for body text')}
          </Text>
        </Inline>
        <Text size="xs" tone="caption">Minimum for body text is {MIN_TEXT_CONTRAST}:1</Text>
      </Inline>
      <Inline wrap>
        <Text size="xs" tone="muted">Tested with this background</Text>
        {suggested.map(role => (
          <Button key={role} size="sm" kind={text === role ? 'secondary' : 'ghost'}
            aria-pressed={text === role} onClick={() => setText(role)}>{role}</Button>
        ))}
      </Inline>
    </Stack>
  )
}

export function TypeScale() {
  const values = useTokenValues(typeNames)
  const [text, setText] = useState('')
  return (
    <Stack gap={4}>
      <Inline gap={3} justify="between" wrap>
        <Text as="h2" size="xl" weight="semibold" tone="heading">Inter Variable</Text>
        <Button kind="ghost" disabled={!text} onClick={() => setText('')}>Reset samples</Button>
      </Inline>
      <Input aria-label="Preview text" value={text} onChange={e => setText(e.target.value)}
        placeholder="Type here to compare the same words at every size" />
      <div className="spec-list">{type.map(([size, weight, name, sample, variant]) => (
        <CopySample key={name} className="spec-type" value={variable('--text-' + size)}>
          <span className="spec-meta">{name}<small>--text-{size} = {values['--text-' + size]} / {values['--weight-' + weight]}</small></span>
          <Text variant={variant} size={size} weight={weight} tone="heading">{text.trim() || sample}</Text>
        </CopySample>
      ))}</div>
    </Stack>
  )
}

function Measurements({ rows, names }) {
  const values = useTokenValues(names)
  const max = Math.max(...names.map(token => parseFloat(values[token]) || 0), 1)
  return (
    <div className="spec-list">
      {rows.map(([token, note]) => (
        <CopySample className="spec-spacing" key={token} value={variable(token)}>
          <b>{token}</b>
          <span className="spec-bar" style={{ width: ((parseFloat(values[token]) || 0) / max) * 100 + '%' }} />
          <code>{values[token]}</code>
          <small>{note}</small>
        </CopySample>
      ))}
    </div>
  )
}

export const SpacingScale = () => <Measurements rows={spacingSteps} names={spacingNames} />
export const SpacingTable = () => <Measurements rows={sizes} names={sizeNames} />
export const DurationTokens = () => <Measurements rows={durations} names={durationNames} />

export function Radii() {
  const values = useTokenValues(radiusNames)
  return (
    <div className="spec-shapes">
      {radii.map(([token, label]) => (
        <CopySample key={token} className="spec-shape" value={variable(token)}>
          <span style={{ borderRadius: variable(token) }} />
          <small>{label} {values[token]}</small><b>{token}</b>
        </CopySample>
      ))}
    </div>
  )
}

export function Shadows() {
  return (
    <div className="spec-shapes">
      {shadows.map(([token, label]) => (
        <CopySample key={token} className="spec-shape raised" value={variable(token)}>
          <span style={{ boxShadow: variable(token) }} />
          <small>{label}</small><b>{token}</b>
        </CopySample>
      ))}
    </div>
  )
}

function Ease({ token, use }) {
  const [on, setOn] = useState(false)
  return (
    <button type="button" className="spec-ease" aria-pressed={on} onClick={() => setOn(!on)}>
      <span className="spec-track"><i style={{ transitionTimingFunction: variable(token) }} /></span>
      <b>{token}</b><small>{use}</small>
    </button>
  )
}

export const Easings = () => <div className="spec-list">{curves.map(([token, use]) => <Ease key={token} token={token} use={use} />)}</div>

export function IconGrid() {
  const [query, setQuery] = useState('')
  const term = query.toLowerCase().trim()
  const results = Object.keys(icons).filter(name => name.toLowerCase().includes(term)).sort()
  return (
    <Stack gap={4}>
      <Inline className="spec-search" justify="between">
        <PrefixInput icon="search" aria-label="Search icons" placeholder="Search icons" value={query} clearable onChange={setQuery} />
        <Text size="xs" tone="muted" tabular role="status">
          {results.length ? results.length + (results.length === 1 ? ' icon' : ' icons') : 'No matching icons'}
        </Text>
      </Inline>
      <div className="spec-icons">{results.map(name => (
        <CopySample key={name} className="spec-icon" value={name}>
          <Icon name={name} /><small>{name}</small>
        </CopySample>
      ))}</div>
    </Stack>
  )
}
