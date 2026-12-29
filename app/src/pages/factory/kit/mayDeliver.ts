import { besideOthers } from '../../../lib/rights/rights.ts'

export const mayDeliver = (build: { id: string; mayDeliver?: unknown } | null | undefined): boolean => !besideOthers() || build?.mayDeliver === true
