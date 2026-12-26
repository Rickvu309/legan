import { isRefusal, NotSent, refusalOf } from '../kit/refusal.ts'

const DONE = { ready: 'marked ready', draft: 'back to draft', cancel: 'canceled' }

export type BulkChange = keyof typeof DONE

const wayOf = (error: unknown): 'refused' | 'not sent' | 'no answer' => isRefusal(error) ? 'refused' : error instanceof NotSent ? 'not sent' : 'no answer'

export function bulkWords(change: BulkChange, done: number, leftOut: number, failed: readonly unknown[]): string {
  const ways = failed.map(wayOf)
  if (!done && new Set(ways).size === 1) return refusalOf(failed[0])
  const silent = ways.filter(way => way === 'no answer').length
  const left = leftOut + failed.length - silent
  return [`${done || 'None'} ${DONE[change]}`, ...(left ? [`${left} left out`] : []), ...(silent ? [`no answer for ${silent}`] : [])].join(', ')
}
