import { besideOthers } from '../../../lib/rights/rights.ts'

export const mayDeliver = (build: { id: string; mayDeliver?: unknown } | null | undefined): boolean => !besideOthers() || build?.mayDeliver === true

type Watched = { unseen?: { reason?: unknown } | null | undefined }

export const refreshesItself = (build: Parameters<typeof mayDeliver>[0], delivery: Watched | null | undefined): boolean => mayDeliver(build) && delivery?.unseen?.reason !== 'not_by_itself'
