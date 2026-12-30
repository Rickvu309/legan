import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpecRevision } from '../../../../../shared/index.ts'
import { eventsOf } from './events.ts'
import { offersOf, withOffers } from './offers.ts'
import { repositoriesOn } from './repositories.ts'

const AT = '2027-01-10T08:00:00.000Z'
const revision = (key: string, n: number, texts: string[]): SpecRevision => ({
  id: `${key}:${n}`, kind: 'requirement', of: key, key, project: 'p', n, title: key, criteria: texts.map((text, i) => ({ id: `${key}-c${i + 1}`, text })), requirements: [], mark: '', at: AT, by: 'me', cause: 'approved',
})
const approved = (...pins: [string, number][]) => ({ approved: { revision: 1, at: AT, by: 'me', requirements: pins.map(([id, n]) => ({ id, revision: n })) } })
const revisions = [revision('REQ-1', 1, ['Old.']), revision('REQ-1', 2, ['One.', 'Two.']), revision('REQ-2', 1, ['Three.'])]

test('a blueprint offers the criteria of the requirement revisions it was approved with, each with its id', () => {
  assert.deepEqual(offersOf(approved(['REQ-1', 2], ['REQ-2', 1]), revisions), [
    { id: 'REQ-1-c1', text: 'One.', from: 'REQ-1' }, { id: 'REQ-1-c2', text: 'Two.', from: 'REQ-1' }, { id: 'REQ-2-c1', text: 'Three.', from: 'REQ-2' },
  ])
  assert.deepEqual(offersOf(undefined, revisions), [])
})

test('another blueprint replaces untouched offers and keeps what the person wrote or changed', () => {
  const before = offersOf(approved(['REQ-1', 2]), revisions)
  const now = offersOf(approved(['REQ-2', 1]), revisions)
  const own = [{ id: 'REQ-1-c1', text: 'One, changed.' }, { id: 'REQ-1-c2', text: 'Two.' }, { id: 'mine', text: 'Mine.' }]
  assert.deepEqual(withOffers(own, before, now).map(one => one.text), ['Three.', 'One, changed.', 'Mine.'])
  assert.deepEqual(withOffers(own, before, [...before, ...now], [now[0]!.id, 'gone']).map(one => one.text), ['Three.', 'One, changed.', 'Mine.'])
  assert.deepEqual(withOffers([], [], now, ['gone']), [])
})

test('a repository on two computers is one choice, and a computer that reports none adds nothing', () => {
  const repo = { key: 'github.com/acme/app', name: 'app', defaultBranch: 'main', host: 'github' as const, checks: [] }
  assert.deepEqual(repositoriesOn([{ name: 'A', repos: [repo] }, { name: 'B', repos: [repo] }, { name: 'C', repos: null }]), [{ key: repo.key, name: 'acme/app', computers: ['A', 'B'] }])
})

test('two repositories that differ only in their host stay two choices, each with its own name', () => {
  const repo = (key: string) => ({ key, name: 'app', defaultBranch: 'main', host: 'other' as const, checks: [] })
  const choices = repositoriesOn([{ name: 'A', repos: [repo('github.com/acme/app'), repo('github.com.evil.example/acme/app')] }])
  assert.deepEqual(choices.map(one => one.name), ['acme/app', 'github.com.evil.example/acme/app'])
})

test('the activity is in the order things happened with every attempt in it', () => {
  const attempt = (n: number) => ({ id: `a${n}`, n, startedAt: `2027-01-1${n}T08:00:00.000Z` }) as Parameters<typeof eventsOf>[1]['attempts'][number]
  const review = { id: 'r1', order: 'o', attempt: 'a1', decision: 'changes_requested', at: '2027-01-11T09:00:00.000Z' } as Parameters<typeof eventsOf>[1]['reviews'][number]
  const events = eventsOf({ id: 'o', createdAt: AT, canceledAt: null }, { attempts: [attempt(1), attempt(2)], reviews: [review], deliveries: [] })
  assert.deepEqual(events.map(one => one.text), ['created the work order', 'started attempt 1', 'asked for changes after attempt 1', 'started attempt 2'])
})

test('the activity names who made the order ready, built, checked, reviewed and delivered where the record says so', () => {
  type Facts = Parameters<typeof eventsOf>[1]
  const step = { by: 'p', agent: { id: 'grant', name: 'Claude Code' } }
  const attempt = { id: 'a1', n: 1, startedAt: '2027-01-11T08:00:00.000Z', startedBy: step, press: { at: '2027-01-11T08:30:00.000Z', startedBy: step } } as Facts['attempts'][number]
  const review = { id: 'r1', order: 'o', attempt: 'a1', decision: 'accepted', at: '2027-01-11T09:00:00.000Z', ...step } as Facts['reviews'][number]
  const delivery = { id: 'd1', order: 'o', attempt: 'a1', state: 'delivered', startedAt: '2027-01-11T10:00:00.000Z', endedAt: null, startedBy: step } as Facts['deliveries'][number]
  const events = eventsOf({ id: 'o', createdAt: '2027-01-10T08:00:00.000Z', canceledAt: null, createdBy: step, readyBy: { ...step, at: '2027-01-10T09:00:00.000Z' } }, { attempts: [attempt], reviews: [review], deliveries: [delivery] })
  assert.deepEqual(events.map(one => one.text), ['created the work order', 'made the work order ready', 'started attempt 1', 'ran the checks of attempt 1', 'accepted attempt 1', 'delivered attempt 1'])
  assert.deepEqual(events.map(one => one.step?.agent.name), events.map(() => 'Claude Code'))
})
