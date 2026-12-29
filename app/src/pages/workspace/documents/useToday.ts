import { useTimePassed } from '../../../lib/timePassed/useTimePassed.ts'

export function useToday(): number {
  const today = new Date(Date.now()).setHours(0, 0, 0, 0)
  const tomorrow = new Date(today).setHours(24, 0, 0, 0)
  useTimePassed([today, tomorrow].map(at => new Date(at).toISOString()))
  return today
}
