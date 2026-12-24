export type NeedReason = 'waiting' | 'finished' | 'failed' | 'due' | 'working'

export type Need = {
  id: string
  since: string
  reason: NeedReason
  product: 'office' | 'factory'
  title: string
  key: string | null
  project: string | null
  path: string
  step: string
  count: number
  issue: string | null
  session: string | null
  run: string | null
}
