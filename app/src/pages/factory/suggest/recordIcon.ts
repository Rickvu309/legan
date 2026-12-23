import type { RecordKind } from '../kit/kinds.ts'
import '../frame/icons.ts'

export const ICON: Record<RecordKind, string> = { requirement: 'facRequirements', blueprint: 'facBlueprints', workOrder: 'facWorkOrders', testCase: 'facTests', testRun: 'facTests', feedback: 'facFeedback', theme: 'facFeedback' }
