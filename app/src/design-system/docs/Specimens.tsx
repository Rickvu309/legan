import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Icon } from '../icons/Icon.tsx'
import { icons } from '../icons/icons.ts'
import { Field } from '../components/forms/Field/Field.tsx'
import { Input } from '../components/forms/Input/Input.tsx'
import { Select } from '../components/forms/Select/Select.tsx'
import { Button } from '../components/actions/Button/Button.tsx'
import { contrastRatio, MIN_TEXT_CONTRAST, textSurfaces, TONES } from '../tokens/contrast.ts'
import { PrefixInput } from '../components/forms/PrefixInput/PrefixInput.tsx'
import { Text, type TextSize, type TextVariant, type TextWeight } from '../components/primitives/Text/Text.tsx'
import { Inline, Stack, SPACING, spacingToken } from '../components/primitives/Stack/Stack.tsx'
import { copyWithToast } from '../overlays/OverlayHost/OverlayHost.tsx'
import { curves, durations, durationNames, milliseconds, useTokenValues } from './tokenValues.ts'
import './Specimens.css'

export type ColorToken = [token: string, role: string, surface?: string]
export type ColorGroupEntry = [group: string, tokens: ColorToken[]]
export type MeasurementRow = [token: string, note: string, wide?: boolean]
type TypeRow = [size: TextSize | 'editor-heading', weight: TextWeight, name: string, sample: string, variant?: TextVariant]
type NamedToken = [token: string, label: string]

export const COLORS: ColorGroupEntry[] = [
  ['Surfaces', [
    ['--shell', 'Workspace'], ['--panel', 'Panel'], ['--raised', 'Menu'], ['--group-surface', 'Group header'],
  ]],
  ['Text', [
    ['--heading', 'Title'], ['--body', 'Body'], ['--muted', 'Secondary'], ['--caption', 'Caption'],
    ['--ink', 'Logo'], ['--on-fill', 'Avatar', '--external-avatar'], ['--on-bright', 'Light label', '--paper'],
    ['--on-signal', 'Badge', '--pending'],
  ]],
  ['Tones', TONES.map((tone): ColorToken => [`--tone-${tone}-text`, tone[0]!.toUpperCase() + tone.slice(1), `--tone-${tone}-tint`])],
  ['Interaction', [
    ['--hover-row', 'Row hover'], ['--hover-control', 'Button hover'], ['--hover-raised', 'Menu hover'], ['--row-highlight', 'Focus'],
    ['--press', 'Button press'], ['--pressed', 'Active tab'], ['--selected', 'Selection'], ['--current', 'Current page'],
  ]],
  ['Borders', [
    ['--rule', 'Panel'], ['--separator', 'Divider'], ['--field', 'Input'], ['--hairline', 'Button'],
    ['--control-off', 'Checkbox'], ['--selected-edge', 'Selected card'], ['--tree-line', 'Sub-issue'], ['--key-edge', 'Keycap'],
  ]],
  ['Actions', [
    ['--accent', 'Primary'], ['--accent-hover', 'Hover'], ['--accent-text', 'Link', '--panel'], ['--on-accent', 'Label', '--accent'],
    ['--accent-tint', 'Highlight'], ['--selection-bg', 'Selected text'], ['--destructive', 'Delete'], ['--destructive-hover', 'Delete hover'],
  ]],
  ['Status', [
    ['--status', 'Inactive'], ['--status-todo', 'Todo'], ['--status-backlog', 'Backlog'], ['--status-triage', 'Triage'], ['--urgent', 'Urgent'], ['--skipped', 'Skipped'],
    ['--review', 'In review'], ['--pending', 'Pending'], ['--error', 'Error'], ['--idle', 'Away'],
  ]],
  ['Tones', TONES.map((tone): ColorToken => [`--tone-${tone}-text`, tone[0]!.toUpperCase() + tone.slice(1), `--tone-${tone}-tint`])],
  ['Feedback and labels', [
    ['--error-text', 'Validation', '--panel'], ['--warning-text', 'Warning', '--warning-tint'], ['--warning-tint', 'Warning fill'],
    ['--favorite', 'Favorite'], ['--external-avatar', 'Guest'], ['--email', 'Email'],
  ]],
  ['Documents and overlays', [
    ['--paper', 'Page'], ['--paper-ink', 'Text', '--paper'], ['--paper-caption', 'Caption', '--paper'], ['--paper-rule', 'Divider'],
    ['--paper-header', 'Header'], ['--paper-accent', 'Accent'], ['--paper-accent-text', 'Accent text', '--paper'], ['--viewer-bar', 'Toolbar'], ['--viewer-scrim', 'Preview backdrop'], ['--scrim', 'Dialog backdrop'],
  ]],
  ['Charts', [
    ['--chart-mid', 'Medium'], ['--chart-low', 'Low'], ['--chart-neutral', 'Other'],
  ]],
]
const foregrounds = new Set(['--heading', '--body', '--muted', '--caption', '--ink'])
const type: TypeRow[] = [
  ['3xl', 'semibold', 'Display', 'Kestrel Co'],
  ['2xl', 'semibold', 'Document or issue title', 'Tax alert brief'],
  ['xl', 'semibold', 'Dialog title', 'Create a team'],
  ['editor-heading', 'semibold', 'Editor heading', 'Before sending', 'editor-heading'],
  ['lg', 'semibold', 'Section', 'No issues yet'],
  ['lg', 'normal', 'Reading', 'Review the changes before sending.'],
  ['md', 'regular', 'Supporting text', 'Legan drafts the first step.'],
  ['sm', 'medium', 'Page or row title', 'Draft the client tax alert'],
  ['sm', 'normal', 'Menu item', 'Change status'],
  ['sm', 'normal', 'Issue ID', 'ADV-126', 'id'],
  ['xs', 'normal', 'Caption', 'Updated Jan 12 by Lan'],
  ['2xs', 'medium', 'Small label', 'New'],
]
const spacingSteps = SPACING.map((step): MeasurementRow => [spacingToken(step), `gap={${step}}`])
const spacingNames = spacingSteps.map(([name]) => name)
const sizes: MeasurementRow[] = [
  ['--panel-gutter', 'Shared edge for tabs, controls and lists'],
  ['--panel-title-inset', 'Align the title with the first tab label'],
  ['--panel-header-height', 'Panel header'],
  ['--toolbar-height', 'One line of tabs and actions'],
  ['--group-height', 'Group heading'],
  ['--row-height', 'List and table rows'],
  ['--row-indent', 'One level of nesting'],
  ['--rail-width', 'Workspace navigation'],
  ['--board-column-width', 'Maximum board column width', true],
  ['--board-column-header', 'Board column header'],
  ['--board-card-inset', 'Board card inset'],
  ['--menu-item-height', 'Menu options'],
  ['--command-item-height', 'Command results'],
  ['--control-sm', 'Compact controls'],
  ['--control-md', 'Buttons and tabs'],
  ['--control-lg', 'Large controls'],
  ['--control-touch', 'Tall fields'],
]
const radii: NamedToken[] = [
  ['--r-xs', 'Extra small'], ['--r-sm', 'Small'], ['--r-md', 'Medium'], ['--r-item', 'Item'],
  ['--r-card', 'Card'], ['--r-panel', 'Panel'], ['--r-menu', 'Menu'], ['--r-dialog', 'Dialog'], ['--r-pill', 'Pill'],
]
const shadows: NamedToken[] = [
  ['--shadow-knob', 'Switch'], ['--shadow-control', 'Control'],
  ['--shadow-card', 'Card'], ['--shadow-float', 'Floating item'], ['--shadow-menu', 'Menu'], ['--shadow-command', 'Command menu'], ['--shadow-dialog', 'Dialog'],
]
const typeNames = type.flatMap(([size, weight]) => ['--text-' + size, '--weight-' + weight])
const sizeNames = sizes.map(([name]) => name)
const radiusNames = radii.map(([name]) => name)
const variable = (token: string) => `var(${token})`

interface CopySampleProps {
  value: string
  className?: string
  children?: ReactNode
  title?: string
}

function CopySample({ value, className, children, title }: CopySampleProps) {
  const label = 'Copy ' + value
  return (
    <button type="button" className={className} title={title || label} onClick={() => copyWithToast(value, 'Copied ' + value)}>
      <span className="sr-only">Copy </span>{children}
    </button>
  )
}

export interface SpecimenProps {
  title?: ReactNode
  children?: ReactNode
}

export function Specimen({ title, children }: SpecimenProps) {
  return (
    <Stack as="section" className="spec-box" padding={4} gap={3}>
      {title && <Text as="h2" size="md" weight="semibold" tone="heading">{title}</Text>}
      {children}
    </Stack>
  )
}

export interface ColorGroupProps {
  tokens: ColorToken[]
}

export function ColorGroup({ tokens }: ColorGroupProps) {
  const names = useMemo(() => tokens.map(([name]) => name), [tokens])
  const values = useTokenValues(names)
  return (
    <div className="spec-swatches">
      {tokens.map(([token, role, surface]) => {
        const text = foregrounds.has(token) || surface
        const style: CSSProperties = text
          ? { color: variable(token), background: variable(surface || '--panel') }
          : { background: variable(token) }
        return (
          <CopySample key={token} className="spec-swatch" value={variable(token)}>
            <span className="spec-color" aria-hidden="true" style={style}>{text && 'Aa'}</span>
            <b>{token}</b>
            <small>{role}</small>
            <span className="spec-value">{values[token]}</span>
            <Icon name="copy" />
          </CopySample>
        )
      })}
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
  const suggested = textRoles.filter(role => textSurfaces[role]!.includes(background))
  const styleFor = (token: string) => ({ background: variable(token) })
  const options = (roles: string[]) => roles.map(role => ({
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
        <Text size="2xl" weight="semibold" tone="inherit">Draft the client tax alert</Text>
        <Text tone="inherit">ADV-84 updated yesterday by Lan</Text>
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
        placeholder="Preview text" />
      <div className="spec-list">{type.map(([size, weight, name, sample, variant]) => (
        <CopySample key={name} className="spec-type" value={variable('--text-' + size)}>
          <span className="spec-meta">{name}<small>--text-{size}</small></span>
          <span className="spec-numbers">{values['--text-' + size]} / {values['--weight-' + weight]}</span>
          <Text variant={variant} size={size === 'editor-heading' ? undefined : size} weight={weight} tone="heading">{text.trim() || sample}</Text>
        </CopySample>
      ))}</div>
    </Stack>
  )
}

interface MeasurementsProps {
  rows: MeasurementRow[]
  names: string[]
  duration?: boolean
}

function Measurements({ rows, names, duration = false }: MeasurementsProps) {
  const raw = useTokenValues(names)
  const values = duration ? Object.fromEntries(Object.entries(raw).map(([token, value]) => [token, milliseconds(value) + 'ms'])) : raw
  const max = duration ? Math.max(...names.map(token => milliseconds(raw[token])), 1) : null
  return (
    <div className="spec-list">
      {rows.map(([token, note, wide]) => (
        <CopySample className={wide ? 'spec-spacing spec-wide' : 'spec-spacing'} key={token} value={variable(token)}>
          <b>{token}</b>
          <span className="spec-bar" style={{ width: duration ? milliseconds(raw[token]) / max! * 100 + '%' : variable(token) }} />
          <code>{values[token]}</code>
          <small>{note}</small>
        </CopySample>
      ))}
    </div>
  )
}

export const SpacingScale = () => <Measurements rows={spacingSteps} names={spacingNames} />
export const SpacingTable = () => <Measurements rows={sizes} names={sizeNames} />
export const DurationTokens = () => <Measurements rows={durations} names={durationNames} duration />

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

interface EaseProps {
  token: string
  use: string
}

function Ease({ token, use }: EaseProps) {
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
          <span className="spec-icon-box"><Icon name={name} /></span><small>{name}</small>
        </CopySample>
      ))}</div>
    </Stack>
  )
}
