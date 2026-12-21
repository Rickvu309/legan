import type { KeyboardEvent, ReactNode } from 'react'

export interface ChoiceOption {
  id: string
  label?: ReactNode
  disabled?: boolean
}

export type Choice<T extends ChoiceOption> = T | ({ id: string, label: string } & { [K in Exclude<keyof T, 'id' | 'label'>]?: undefined })

export interface ChoiceButtonProps {
  type: 'button'
  tabIndex: number
  disabled: boolean | undefined
  onClick: () => void
}

export interface Choices<T extends ChoiceOption> {
  options: Choice<T>[]
  propsFor(item: Choice<T>): ChoiceButtonProps
  onKeyDown(event: KeyboardEvent<HTMLElement>): void
}

export function choices<T extends ChoiceOption = ChoiceOption>(
  items: readonly (T | string)[], value: string | undefined, onChange?: (id: string) => void, verticalKeys?: boolean,
): Choices<T>
export function choices(
  items: readonly (ChoiceOption | string)[], value: string | undefined, onChange?: (id: string) => void, verticalKeys = false,
): Choices<ChoiceOption> {
  const options = items.map((item): ChoiceOption => typeof item === 'object' ? item : { id: item, label: item })
  const enabled = options.filter(o => !o.disabled)
  const selected = enabled.find(o => o.id === value) || enabled[0]

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || !enabled.length) return
    const group = event.currentTarget
    const buttons = [...group.querySelectorAll<HTMLButtonElement>('button:enabled')]
    const from = buttons.indexOf(event.target as HTMLButtonElement)
    if (from < 0) return
    const forward = getComputedStyle(group).direction === 'rtl' ? -1 : 1
    const steps: Record<string, number> = { ArrowRight: forward, ArrowLeft: -forward }
    if (verticalKeys) Object.assign(steps, { ArrowDown: 1, ArrowUp: -1 })
    let to: number
    if (event.key === 'Home') to = 0
    else if (event.key === 'End') to = enabled.length - 1
    else if (Object.hasOwn(steps, event.key)) to = (from + steps[event.key]! + enabled.length) % enabled.length
    else return
    event.preventDefault()
    buttons[to]?.focus()
    if (enabled[to]!.id !== value) onChange?.(enabled[to]!.id)
  }

  const propsFor = (item: ChoiceOption): ChoiceButtonProps => ({
    type: 'button',
    tabIndex: item === selected ? 0 : -1,
    disabled: item.disabled,
    onClick: () => onChange?.(item.id),
  })
  return { options, propsFor, onKeyDown }
}
