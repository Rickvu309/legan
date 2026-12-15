import { isHexColor } from './palette.js'

// Opaque sRGB roles used for regular text. Shared by the token check and Storybook.
export const MIN_TEXT_CONTRAST = 4.5
const surfaces = ['--panel', '--raised', '--shell', '--selected', '--accent-tint', '--row-highlight', '--hover-raised']
const navigation = [...surfaces, '--current', '--group-surface']
export const textSurfaces = {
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
}

function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(byte => {
    const c = parseInt(byte, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(foreground, background) {
  if (!isHexColor(foreground) || !isHexColor(background)) return null
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

// Preserve user-supplied colors. Initials and checkmarks take the higher
// contrast of black and white. CSS handles token references and fallback fills.
export function colorForeground(background) {
  if (!isHexColor(background)) return undefined
  const light = luminance(background) + 0.05
  return light / 0.05 > 1.05 / light ? 'var(--on-bright)' : 'var(--on-fill)'
}
