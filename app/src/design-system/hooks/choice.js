// One tab stop per group. Arrow keys wrap and skip disabled options.
export function choices(items, value, onChange, verticalKeys = false) {
  const options = items.map(item => typeof item === 'object' ? item : { id: item, label: item })
  const enabled = options.filter(o => !o.disabled)
  const selected = enabled.find(o => o.id === value) || enabled[0]

  function onKeyDown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || !enabled.length) return
    const group = event.currentTarget
    const buttons = [...group.querySelectorAll('button:enabled')]
    const from = buttons.indexOf(event.target)
    if (from < 0) return
    const forward = getComputedStyle(group).direction === 'rtl' ? -1 : 1
    const steps = { ArrowRight: forward, ArrowLeft: -forward }
    if (verticalKeys) Object.assign(steps, { ArrowDown: 1, ArrowUp: -1 })
    let to
    if (event.key === 'Home') to = 0
    else if (event.key === 'End') to = enabled.length - 1
    else if (Object.hasOwn(steps, event.key)) to = (from + steps[event.key] + enabled.length) % enabled.length
    else return
    event.preventDefault()
    buttons[to]?.focus()
    if (enabled[to].id !== value) onChange?.(enabled[to].id)
  }

  const propsFor = item => ({
    type: 'button',
    tabIndex: item === selected ? 0 : -1,
    disabled: item.disabled,
    onClick: () => onChange?.(item.id),
  })
  return { options, propsFor, onKeyDown }
}
