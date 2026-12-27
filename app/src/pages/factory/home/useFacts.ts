import { useMemo } from 'react'
import { useStore } from '../../../lib/store.ts'
import { belongsTo } from '../documents/model.ts'
import { useEvery, useRecords } from '../kit/useEdits.ts'
import { useTestResults } from '../tests/sending.ts'
import type { HomeFacts } from './home.ts'

const NONE: never[] = []

export function useFacts(project: string): HomeFacts {
  const requirements = useRecords('requirements', project)
  const blueprints = useRecords('blueprints', project)
  const orders = useRecords('workOrders', project)
  const testCases = useRecords('testCases', project)
  const testRuns = useRecords('testRuns', project)
  const everyRequirement = useEvery('requirements', project)
  const everyOrder = useEvery('workOrders', project)
  const everyRun = useEvery('testRuns', project)
  const lessons = useStore(s => s.guidanceNotes) ?? NONE
  const testResults = useTestResults()
  const feedback = useRecords('feedback', project)
  const themes = useRecords('feedbackThemes', project)
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const proposals = useStore(s => s.specProposals) ?? NONE
  const suggestions = useStore(s => s.factorySuggestions) ?? NONE
  const sessions = useStore(s => s.agentSessions)
  const runs = useStore(s => s.agentRuns) ?? NONE
  const chats = useStore(s => s.runs)
  const me = useStore(s => s.session.me)
  const documents = useStore(s => s.documents)
  const resources = useStore(s => s.projects.find(one => one.id === project)?.resources)
  return useMemo(() => {
    const belongs = belongsTo({ id: project, resources: resources ?? NONE }, documents)
    const here = <T extends { project?: string | null }>(list: readonly T[]) => list.filter(one => one.project === project)
    return { project, requirements, blueprints, orders, testCases, testRuns, testResults: here(testResults), feedback, themes, attempts: here(attempts), deliveries, revisions: here(revisions), proposals: here(proposals), suggestions: here(suggestions), sessions: here(sessions).filter(one => !one.creator || one.creator === me), runs, chats: here(chats), documents: documents.filter(one => belongs(one.id)), lessons: here(lessons), every: { requirements: everyRequirement, orders: everyOrder, testRuns: everyRun } }
  }, [project, requirements, blueprints, orders, testCases, testRuns, testResults, feedback, themes, attempts, deliveries, revisions, proposals, suggestions, sessions, runs, chats, me, documents, resources, lessons, everyRequirement, everyOrder, everyRun])
}
