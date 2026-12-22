import type { ListView } from '../../../../../shared/index.ts'

type Choices<V> = { [K in Exclude<keyof V, 'props'>]?: readonly V[K][] }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const flags = (value: Record<string, unknown>) => Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')

export function keptView<V extends ListView>(saved: unknown, base: V, columns: readonly { id: string }[], choices: Choices<V>): V {
  if (!isObject(saved)) return base
  const out: Record<string, unknown> = { ...base }
  for (const key of Object.keys(base) as (keyof V & string)[]) {
    const value = saved[key]
    if (key === 'props') {
      if (isObject(value)) out[key] = { ...base.props, ...Object.fromEntries(flags(value).filter(([id]) => columns.some(c => c.id === id))) }
    } else if (key in choices) {
      if ((choices[key as keyof Choices<V>] as readonly unknown[]).includes(value)) out[key] = value
    } else if (isObject(base[key])) {
      if (isObject(value)) out[key] = Object.fromEntries(flags(value))
    } else if (typeof value === typeof base[key]) out[key] = value
  }
  return out as V
}
