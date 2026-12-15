import { useEffect, useState } from 'react'
import { useDesignSystem } from '../provider/DesignSystemProvider.jsx'

// Read from the rendered theme after the provider has applied it to the document.
// Custom properties containing calc() still need a length context to resolve to px.
export function useTokenValues(names) {
  const { theme } = useDesignSystem()
  const [values, setValues] = useState({})
  useEffect(() => {
    const style = getComputedStyle(document.documentElement)
    const entries = names.map(name => {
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

export const curves = [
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
]

export const durations = [
  ['--speed-highlight-in', 'Highlight a row on hover'],
  ['--duration-instant', 'Tooltip and toolbar fade'],
  ['--duration-fast', 'Small opacity changes'],
  ['--speed-highlight-out', 'Fade the highlight when the pointer leaves'],
  ['--duration-base', 'Buttons, rows, borders and fills'],
  ['--duration-medium', 'Popovers, cards and sliding pills'],
  ['--duration-slow', 'Dialogs, toasts and drops'],
  ['--duration-drawer', 'Sidebars and drawers'],
]

export const curveNames = curves.map(([token]) => token)
export const durationNames = durations.map(([token]) => token)
