import { TODAY } from '../../../data/seed.ts'
import { available } from '../../../lib/available.ts'

const two = (n: number): string => String(n).padStart(2, '0')

export const isoDay = (date: Date): string => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`

export const todayISO = (): string => available('demoCalendar') ? TODAY : isoDay(new Date())
