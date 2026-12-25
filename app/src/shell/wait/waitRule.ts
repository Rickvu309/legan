export type Waited = 'quiet' | 'loading' | 'unreached'

export const LOADING_MS = 1000
export const UNREACHED_MS = 10_000

export const serverAnswered = (remote: { status: string } | undefined): boolean => !remote || remote.status === 'live'

export const surePage = (sure: string | null, id: string | null, known: boolean): string | null => known ? id : sure

export const waitShows = (ms: number): Waited => ms >= UNREACHED_MS ? 'unreached' : ms >= LOADING_MS ? 'loading' : 'quiet'
