import './Kbd.css'

// kind: '' (outlined key cap), 'plain' (filled, inside menus) or 'on-accent' (on a primary button)
export const Kbd = ({ children, kind = '', ...props }) => <kbd className={'kbd ' + kind} {...props}>{children}</kbd>

const MODIFIERS = new Set(['⌘', '⇧', '⌥', '⌃', 'Cmd', 'Ctrl', 'Alt', 'Shift', 'Option', 'Meta'])

// Split a shortcut into the chords pressed one after another.
// '⌘ K' and 'Ctrl F' are one chord; 'G I' and 'G then I' are two. An array lists the keys of one chord.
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

// A shortcut as key caps, with Linear's muted "then" between the steps of a sequence.
export function Keys({ keys, kind, className = '' }) {
  return (
    <span className={'keys ' + className}>
      {shortcutSteps(keys).map((chord, i) => [
        i > 0 && <span key={'t' + i} className="keys-then">then</span>,
        ...chord.map((k, j) => <Kbd key={i + '-' + j} kind={kind}>{k}</Kbd>),
      ])}
    </span>
  )
}
