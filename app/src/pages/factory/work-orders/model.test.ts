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
})

test('a repository on two computers is one choice, and a computer that reports none adds nothing', () => {
  const repo = { key: 'github.com/acme/app', name: 'app', defaultBranch: 'main', host: 'github' as const, checks: [] }
  assert.deepEqual(repositoriesOn([{ name: 'A', repos: [repo] }, { name: 'B', repos: [repo] }, { name: 'C', repos: null }]), [{ key: repo.key, name: 'acme/app', computers: ['A', 'B'] }])
})

test('the activity is in the order things happened and leaves the latest attempt to its own card', () => {
  const attempt = (n: number) => ({ id: `a${n}`, n, startedAt: `2027-01-1${n}T08:00:00.000Z` }) as Parameters<typeof eventsOf>[1]['attempts'][number]
  const review = { id: 'r1', order: 'o', attempt: 'a1', decision: 'changes_requested', at: '2027-01-11T09:00:00.000Z' } as Parameters<typeof eventsOf>[1]['reviews'][number]
  const events = eventsOf({ id: 'o', createdAt: AT, canceledAt: null, latestAttempt: 'a2' }, { attempts: [attempt(1), attempt(2)], reviews: [review], deliveries: [] })
  assert.deepEqual(events.map(one => one.text), ['created the work order', 'started attempt 1', 'asked for changes after attempt 1'])
})
