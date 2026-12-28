import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { SyncedRecords } from '../../../../../shared/index.ts'
import { byKey } from '../kit/kinds.ts'
import { buildingNow, needsYou, type HomeFacts, type HomeRow } from './home.ts'

type Row = { title: string; key: string | null; step: string; count: number; path: string; at: string }
type Cases = { records: { [C in keyof SyncedRecords]: SyncedRecords[C][] }; waiting: Record<string, Row[]>; building: Record<string, Row[]> }

const { records, waiting, building } = JSON.parse(readFileSync(join(import.meta.dirname, '../../../../../server/src/modules/factory/testing/homeCases.json'), 'utf8')) as Cases

const here = <T extends { project?: string | null }>(project: string, list: readonly T[]): T[] => list.filter(one => one.project === project)
const live = <T extends { key: string; project: string; archivedAt?: string | null }>(project: string, list: readonly T[]): T[] => here(project, list).filter(one => !one.archivedAt).toSorted(byKey)

const factsOf = (project: string): HomeFacts => ({
  project, requirements: live(project, records.requirements), blueprints: live(project, records.blueprints), orders: live(project, records.workOrders), testCases: live(project, records.testCases), testRuns: live(project, records.testRuns),
  feedback: live(project, records.feedback), themes: live(project, records.feedbackThemes), attempts: here(project, records.workAttempts), deliveries: records.workDeliveries, revisions: here(project, records.factoryRevisions),
  proposals: here(project, records.specProposals), suggestions: here(project, records.factorySuggestions), testResults: here(project, records.testResults), sessions: here(project, records.agentSessions), lessons: here(project, records.guidanceNotes),
  runs: [], chats: [], documents: [], every: { requirements: here(project, records.requirements), orders: here(project, records.workOrders), testRuns: here(project, records.testRuns) },
})

const sorted = (rows: readonly Row[]): Row[] => rows.toSorted((a, b) => a.path.localeCompare(b.path) || a.step.localeCompare(b.step))
const shown = (rows: readonly HomeRow[]): Row[] => sorted(rows.map(({ title, key, step, count = 1, to, at }) => ({ title, key, step, count, path: to, at })))

for (const project of ['portal', 'crm', 'empty']) {
  test(`Home lists what the server lists for the project ${project}`, () => {
    assert.deepEqual(shown(needsYou(factsOf(project))), sorted(waiting[project]!))
    assert.deepEqual(shown(buildingNow(factsOf(project))), sorted(building[project]!))
  })
}
