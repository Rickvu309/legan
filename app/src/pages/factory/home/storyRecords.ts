import { getState, update, type AppState } from '../../../lib/store.ts'
import { data } from '../demo.ts'

const pick = <T extends { key: string }>(list: readonly T[], ...keys: string[]): T[] => keys.map(key => list.find(one => one.key === key)!)

export const NO_RECORDS = {
  requirements: [], blueprints: [], workOrders: [], workAttempts: [], workReviews: [], workDeliveries: [], specProposals: [], factorySuggestions: [], factoryComments: [],
  testCases: [], testRuns: [], testResults: [], feedback: [], feedbackThemes: [], factoryPhases: [], agentSessions: [], agentRuns: [], runs: [],
} satisfies Partial<AppState>

export function smallProject() {
  const { requirements, blueprints, workOrders, workAttempts, workReviews } = data()
  const guide = getState().documents.find(one => one.title === 'Invoice reminder guide')!
  update({
    ...NO_RECORDS,
    requirements: pick(requirements, 'REQ-1', 'REQ-2', 'REQ-3'),
    blueprints: pick(blueprints, 'BP-1', 'BP-2'),
    workOrders: pick(workOrders, 'WO-1', 'WO-2'),
    workAttempts: workAttempts.filter(one => one.order === 'wor-1'),
    workReviews: workReviews.filter(one => one.order === 'wor-1'),
    documents: [guide],
  })
}
