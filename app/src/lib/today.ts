import { TODAY } from '../data/seed.ts'
import { available } from './available.ts'

const pad = (n: number): string => String(n).padStart(2, '0')
export const isoDay = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export const todayISO = (demoDay: string = TODAY): string => available('demoCalendar') ? demoDay : isoDay(new Date())

export function today(): Date {
  const [y, m, d] = todayISO().split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d)
}

export const addDays = (date: Date, n: number): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)
