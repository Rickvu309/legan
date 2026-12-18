import './Kbd.css'

const onMac = () => typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform)
const MAC = { Mod: '⌘', Cmd: '⌘', Command: '⌘', Meta: '⌘', Ctrl: '⌃', Control: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧' }
const OTHER = { Mod: 'Ctrl', Cmd: 'Ctrl', Command: 'Ctrl', Meta: 'Ctrl', '⌘': 'Ctrl', Control: 'Ctrl', '⌃': 'Ctrl', Option: 'Alt', '⌥': 'Alt', '⇧': 'Shift' }
export const keyLabel = key => (typeof key === 'string' && (onMac() ? MAC : OTHER)[key]) || key

export const Kbd = ({ children, kind = '', variant, ...props }) => <kbd className={'kbd ' + (variant ?? kind)} {...props}>{keyLabel(children)}</kbd>

const MODIFIERS = new Set(['Mod', '⌘', '⇧', '⌥', '⌃', 'Cmd', 'Ctrl', 'Alt', 'Shift', 'Option', 'Meta'])

export function shortcutSteps(keys) {
  if (Array.isArray(keys)) return [keys]
  const steps = []
  let chord = []
  for (const token of String(keys).trim().split(/\s+/).filter(Boolean)) {
    if (/^then$/i.test(token)) {
      if (chord.length) steps.push(chord)
      chord = []
      continue
    }
    const pending = chord.length > 0 && !MODIFIERS.has(chord.at(-1))
    if (pending) { steps.push(chord); chord = [] }
    chord.push(token)
  }
  if (chord.length) steps.push(chord)
  return steps
}

export function Keys({ keys, kind, variant, className = '' }) {
  return (
    <span className={'keys ' + className}>
      {shortcutSteps(keys).map((chord, i) => [
        i > 0 && <span key={'t' + i} className="keys-then">then</span>,
        ...chord.map((k, j) => <Kbd key={i + '-' + j} kind={variant ?? kind}>{k}</Kbd>),
      ])}
    </span>
  )
}
