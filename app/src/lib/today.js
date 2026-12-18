import { TODAY } from '../data/seed.js'
import { available } from './available.js'

const pad = n => String(n).padStart(2, '0')
export const isoDay = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export const todayISO = (demoDay = TODAY) => available('demoCalendar') ? demoDay : isoDay(new Date())

export function today() {
  const [y, m, d] = todayISO().split('-').map(Number)
  return new Date(y, m - 1, d)
}

export const addDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)
