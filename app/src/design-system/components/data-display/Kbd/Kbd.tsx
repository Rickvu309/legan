import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import './Kbd.css'

export type KbdKind = '' | 'outlined' | 'plain' | 'on-accent'
export type ShortcutKeys = string | string[]

const onMac = () => typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform)
const MAC: Record<string, string> = { Mod: '⌘', Cmd: '⌘', Command: '⌘', Meta: '⌘', Ctrl: '⌃', Control: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧' }
const OTHER: Record<string, string> = { Mod: 'Ctrl', Cmd: 'Ctrl', Command: 'Ctrl', Meta: 'Ctrl', '⌘': 'Ctrl', Control: 'Ctrl', '⌃': 'Ctrl', Option: 'Alt', '⌥': 'Alt', '⇧': 'Shift' }
export const keyLabel = (key: ReactNode): ReactNode => (typeof key === 'string' && (onMac() ? MAC : OTHER)[key]) || key

export interface KbdProps extends Omit<ComponentPropsWithoutRef<'kbd'>, 'children'> {
  children?: ReactNode
  kind?: KbdKind
  variant?: KbdKind
}

export const Kbd = ({ children, kind = '', variant, ...props }: KbdProps) => <kbd className={'kbd ' + (variant ?? kind)} {...props}>{keyLabel(children)}</kbd>

const MODIFIERS = new Set(['Mod', '⌘', '⇧', '⌥', '⌃', 'Cmd', 'Ctrl', 'Alt', 'Shift', 'Option', 'Meta'])

export function shortcutSteps(keys: ShortcutKeys): string[][] {
  if (Array.isArray(keys)) return [keys]
  const steps: string[][] = []
  let chord: string[] = []
  for (const token of String(keys).trim().split(/\s+/).filter(Boolean)) {
    if (/^then$/i.test(token)) {
      if (chord.length) steps.push(chord)
      chord = []
      continue
    }
    const pending = chord.length > 0 && !MODIFIERS.has(chord.at(-1)!)
    if (pending) { steps.push(chord); chord = [] }
    chord.push(token)
  }
  if (chord.length) steps.push(chord)
  return steps
}

export interface KeysProps {
  keys: ShortcutKeys
  kind?: KbdKind
  variant?: KbdKind
  className?: string
}

export function Keys({ keys, kind, variant, className = '' }: KeysProps) {
  return (
    <span className={'keys ' + className}>
      {shortcutSteps(keys).map((chord, i) => [
        i > 0 && <span key={'t' + i} className="keys-then">then</span>,
        ...chord.map((k, j) => <Kbd key={i + '-' + j} kind={variant ?? kind}>{k}</Kbd>),
      ])}
    </span>
  )
}
