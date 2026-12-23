import type { StageGroup } from '../kit/stages.ts'

type Dated = { group: StageGroup; at: string }

const RANK: Record<StageGroup, number> = { 'Needs you': 0, Working: 1, Ready: 2, Draft: 2, Delivered: 2, Canceled: 3 }

export const byUrgency = (a: Dated, b: Dated): number => RANK[a.group] - RANK[b.group] || b.at.localeCompare(a.at)
