import { useEffect, useState } from 'react'
import { useDesignSystem } from '../provider/DesignSystemProvider.tsx'

export const milliseconds = (value: string | null | undefined): number => {
  const time = /^(-?[\d.]+)(m?s)$/.exec(value ?? '')
  return time ? Math.round(parseFloat(time[1]!) * (time[2] === 's' ? 1000 : 1)) : 0
}

export function useTokenValues(names: readonly string[]): Record<string, string> {
  const { theme } = useDesignSystem()
  const [values, setValues] = useState<Record<string, string>>({})
  useEffect(() => {
    const style = getComputedStyle(document.documentElement)
    const entries = names.map((name): [string, string] => {
      const value = style.getPropertyValue(name).trim()
      if (!value.startsWith('calc(')) return [name, value]
      const measure = document.createElement('span')
      measure.style.cssText = `position:absolute; visibility:hidden; width:var(${name})`
      document.body.append(measure)
      const px = getComputedStyle(measure).width
      measure.remove()
      return [name, px]
    })
    setValues(Object.fromEntries(entries))
  }, [names, theme])
  return values
}

export const curves: [token: string, use: string][] = [
  ['--ease-quad-out', 'Hover and fade'],
  ['--ease-cubic-out', 'Compact panels'],
  ['--ease-out', 'Entrance, exit and press'],
  ['--ease-quart-out', 'Cards and popovers'],
  ['--ease-expo-out', 'Command menu and dialogs'],
  ['--ease-list-shift', 'Insert or reorder a row'],
  ['--ease-cubic-in-out', 'Toggles and tab selection'],
  ['--ease-in-out', 'Drop a board card'],
  ['--ease-drawer', 'Panels and drawers'],
  ['--ease-spring-gentle', 'Sheets'],
  ['--ease-spring', 'Sidebar width'],
]

export const durations: [token: string, use: string][] = [
  ['--speed-highlight-in', 'Highlight a row on hover'],
  ['--duration-instant', 'Tooltip and toolbar fade'],
  ['--duration-fast', 'Small opacity changes'],
  ['--speed-highlight-out', 'Fade the highlight when the pointer leaves'],
  ['--duration-base', 'Buttons, rows, borders and fills'],
  ['--duration-medium', 'Popovers, cards and sliding pills'],
  ['--duration-shift', 'Folds, group collapse and reorders'],
  ['--duration-slow', 'Dialogs, toasts and drops'],
  ['--duration-drawer', 'Sidebars and drawers'],
  ['--duration-spring', 'Sidebar width'],
]

export const curveNames = curves.map(([token]) => token)
export const durationNames = durations.map(([token]) => token)
