import { isHexColor } from './palette.ts'

export const MIN_TEXT_CONTRAST = 4.5
const surfaces = ['--panel', '--raised', '--shell', '--selected', '--accent-tint', '--row-highlight', '--hover-raised']
const navigation = [...surfaces, '--current', '--group-surface']
export const TONES = ['neutral', 'info', 'progress', 'review', 'success', 'warning', 'danger'] as const
export type Tone = typeof TONES[number]

export const textSurfaces: Record<string, string[]> = {
  '--heading': navigation,
  '--body': navigation,
  '--muted': navigation,
  '--caption': navigation,
  '--accent-text': surfaces,
  '--error-text': surfaces,
  '--on-accent': ['--accent', '--accent-hover'],
  '--on-fill': ['--destructive', '--destructive-hover', '--external-avatar'],
  '--on-signal': ['--pending', '--review', '--error'],
  '--warning-text': ['--warning-tint', '--panel'],
  '--tone-neutral-text': ['--tone-neutral-tint', ...surfaces],
  '--tone-info-text': ['--tone-info-tint', ...surfaces],
  '--tone-progress-text': ['--tone-progress-tint', ...surfaces],
  '--tone-review-text': ['--tone-review-tint', ...surfaces],
  '--tone-success-text': ['--tone-success-tint', ...surfaces],
  '--tone-warning-text': ['--tone-warning-tint', ...surfaces],
  '--tone-danger-text': ['--tone-danger-tint', ...surfaces],
}

const longHex = (value: string | null | undefined) => /^#[0-9a-f]{3}$/i.test(value ?? '') && value ? '#' + [...value.slice(1)].map(digit => digit + digit).join('') : value

function luminance(hex: string) {
  const [r, g, b] = hex.slice(1).match(/../g)!.map(byte => {
    const c = parseInt(byte, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

export function contrastRatio(foreground: string | null | undefined, background: string | null | undefined): number | null {
  foreground = longHex(foreground)
  background = longHex(background)
  if (!isHexColor(foreground) || !isHexColor(background)) return null
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export function colorForeground(background: string | null | undefined): string | undefined {
  background = longHex(background)
  if (!isHexColor(background)) return undefined
  const light = luminance(background) + 0.05
  return light / 0.05 > 1.05 / light ? 'var(--on-bright)' : 'var(--on-fill)'
}
