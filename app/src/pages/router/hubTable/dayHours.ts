import type { HubHours, OnTimes } from '../../../../../shared/index.ts'
import { gapsIn } from './onWeek.ts'

export type Bar = { hour: number; tokens: number; requests: number; jobs: number }

export type Day = { bars: Bar[]; hour: number; most: number; tokens: number; requests: number; yesterday: number; change: string | null; notCounted: number }

export type OffSpan = { from: number; to: number }

const HOURS = 24
const LONGEST_CHANGE = 999
const SHORTEST_SHOWN = 30 * 60_000

const sum = (bars: readonly Bar[]): number => bars.reduce((all, { tokens }) => all + tokens, 0)

export const clockAt = (hour: number): string => `${hour % 12 || 12}:00 ${hour < 12 ? 'AM' : 'PM'}`

function barsOf(hours: HubHours['today'], day: Date): Bar[] {
  const bars = Array.from({ length: HOURS }, (_, hour): Bar => ({ hour, tokens: 0, requests: 0, jobs: 0 }))
  for (const { at, tokens, requests, jobs } of hours) {
    const time = new Date(at)
    if (time.toDateString() !== day.toDateString()) continue
    const bar = bars[time.getHours()]!
    bar.tokens += tokens
    bar.requests += requests
    bar.jobs += jobs
  }
  return bars
}

function changeText(today: number, before: number, hour: number): string | null {
  if (hour === 0 || before === 0) return null
  const percent = Math.round((today - before) / before * 100)
  const by = `yesterday by ${clockAt(hour)}`
  if (percent === 0) return `As much as ${by}`
  if (percent > LONGEST_CHANGE) return `Over 10 times ${by}`
  return `${Math.abs(percent)}% ${percent > 0 ? 'more' : 'less'} than ${by}`
}

export function dayOf({ today, yesterday, notCounted }: HubHours, now: Date): Day {
  const [bars, before] = [barsOf(today, now), barsOf(yesterday, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))]
  const hour = now.getHours()
  return {
    bars, hour, notCounted, most: Math.max(0, ...bars.map(({ tokens }) => tokens)), tokens: sum(bars), requests: bars.reduce((all, { requests }) => all + requests, 0), yesterday: sum(before),
    change: changeText(sum(bars.slice(0, hour)), sum(before.slice(0, hour)), hour),
  }
}

export function offToday({ hub }: Pick<OnTimes, 'hub'>, now: Date): OffSpan[] {
  const [first] = hub
  if (!first) return []
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
  const from = Math.max(start, Date.parse(first.from))
  const at = (time: number) => (time - start) / (end - start)
  return gapsIn(hub, from, now.getTime()).filter(gap => gap.to - gap.from >= SHORTEST_SHOWN).map(gap => ({ from: at(gap.from), to: at(gap.to) }))
}
