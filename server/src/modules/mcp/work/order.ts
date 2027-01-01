import type { Parts, WorkTarget } from '../types.ts'

export const orderTargets = (_parts: Pick<Parts, 'platform' | 'factory' | 'records' | 'runs' | 'machines'>): readonly WorkTarget[] => []
