import { afterEach } from 'node:test'
import type { Blueprint, Requirement } from '../../../../../shared/index.ts'
import type { Module } from '../../../platform/index.ts'
import { testApp, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { files } from '../../files/index.ts'
import { identity, testSignIn, type TestSignIn } from '../../identity/index.ts'
import { machines } from '../../machines/index.ts'
import { runs } from '../../runs/index.ts'
import { workspace, type MutationResult, type Snapshot } from '../../workspace/index.ts'
import { factory } from '../index.ts'
import { markOf } from '../revisions.ts'

const closers: Array<() => Promise<void>> = []
afterEach(() => Promise.all(closers.splice(0).map(close => close())))

export const BODY = [{ id: 'b1', type: 'p', text: 'Nhắc khách hàng trước hạn nộp hồ sơ.' }]
export const CRITERIA = [{ id: 'c1', text: 'A client gets one reminder three days before the deadline.' }]

export const withFactory = (module: Module<object> = factory): Module[] => [identity, workspace, files, machines, runs, decks, documents, module]

export async function setup(module: Module<object> = factory, options: TestPlatformOptions = {}) {
  const { app, platform } = await testApp(withFactory(module), options)
  closers.push(() => platform.close())
  let turns = 0
  const call = async <T>(who: TestSignIn, method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api${path}`, { method, headers: who.headers, ...(body !== undefined && { body: JSON.stringify(body) }) })
    return { status: res.status, body: (await res.json()) as T & { error?: { code: string } } }
  }
  const sync = async (who: TestSignIn, mutation: Record<string, unknown>) =>
    (await call<{ results: MutationResult[] }>(who, 'POST', '/sync/mutations', { mutations: [mutation] })).body.results[0]
  const record = async (who: TestSignIn, collection: string, id: string) =>
    (await call<Snapshot>(who, 'GET', '/sync/snapshot')).body.records.find(r => r.collection === collection && r.id === id)
  const turn = async (who: TestSignIn, on: boolean) => {
    turns++
    const result = await sync(who, { mutationId: `switch-${turns}`, collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled: on } } } } })
    if (result?.status !== 'applied') throw new Error('The switch was not saved.')
  }
  const mayBuild = (who: TestSignIn, may: boolean) => platform.mayBuild(who.accountId, may)
  const person = async (email: string, project = 'portal') => {
    const who = await testSignIn(app, platform, email)
    mayBuild(who, true)
    await turn(who, true)
    await sync(who, { mutationId: `project-${project}`, collection: 'projects', id: project, op: 'put', data: { id: project, name: 'Client portal' } })
    return who
  }
  const requirement = async (who: TestSignIn, extra: Record<string, unknown> = {}) =>
    (await call<{ requirement: Requirement }>(who, 'POST', '/factory/requirements', { requestId: 'r1', project: 'portal', title: 'Remind clients', body: BODY, criteria: CRITERIA, ...extra })).body.requirement
  const blueprint = async (who: TestSignIn, requirements: string[], extra: Record<string, unknown> = {}) =>
    (await call<{ blueprint: Blueprint }>(who, 'POST', '/factory/blueprints', { requestId: 'b1', project: 'portal', title: 'Reminder job', body: BODY, requirements, ...extra })).body.blueprint
  const marks = async (who: TestSignIn, id: string): Promise<Record<string, string>> => {
    const data = (await record(who, 'blueprints', id))?.data ?? {}
    const linked = Array.isArray(data['requirements']) ? data['requirements'].map(String) : []
    const seen = await Promise.all(linked.map(async one => [one, markOf((await record(who, 'requirements', one))?.data ?? {})] as const))
    return Object.fromEntries([[id, markOf(data)], ...seen])
  }
  const approve = async (who: TestSignIn, id: string, requestId = 'a1', seen?: Record<string, string>) =>
    call<{ blueprint: Blueprint }>(who, 'POST', `/factory/blueprints/${id}/approve`, { requestId, marks: seen ?? (await marks(who, id)) })
  const request = (path: string, init: RequestInit) => app.request(path, init)
  const routes = app.routes.map(({ method, path }) => ({ method, path }))
  return { platform, routes, turn, mayBuild, request, call, sync, record, person, requirement, blueprint, marks, approve }
}
