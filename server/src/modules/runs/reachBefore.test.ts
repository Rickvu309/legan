import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { turnsBefore, type Turn } from './reachBefore.ts'

type Row = Turn & { behind: string[]; isMarked: boolean }

function drawn(seed: number) {
  let state = seed
  const below = (end: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
    return Math.floor((state / 0x80000000) * end)
  }
  const size = 1 + below(14)
  const ids = Array.from({ length: size }, (_, at) => `run_${at}` as RunId)
  const some = <Id extends string>(chance: number, from: readonly Id[]) => from.filter(() => below(100) < chance)
  const [leaves, follows, marks] = [below(60), below(20), below(30)]
  const rows = ids.map((id, at): Row => ({ id, n: String(at + 1), session_id: `ses-${below(4)}`, without: some(leaves, ids.slice(0, at + 1)), behind: some(follows, [...ids, 'run_unknown']), isMarked: below(100) < marks }))
  return { ids: [...ids, 'run_unknown'], rows }
}

const upTo = (rows: readonly Row[], id: string): Row[] => {
  const asked = rows.find(row => row.id === id)
  return asked ? rows.filter(row => row.session_id === asked.session_id && Number(row.n) <= Number(asked.n) && !asked.without.includes(row.id)) : []
}

function chain(rows: readonly Row[], id: string): string[] {
  const behind = new Set([id])
  for (const one of behind) for (const turn of upTo(rows, one)) for (const source of turn.behind) behind.add(source)
  return [...behind]
}

test('the turns before each run, and what they reach, are the same as when each run is looked at alone', () => {
  const seen = { closed: 0, open: 0, 'only through another chat': 0, 'only without a turn': 0 }
  for (let seed = 1; seed <= 4_000; seed++) {
    const { ids, rows } = drawn(seed)
    const turns = turnsBefore(rows)
    const [near, far] = [turns.reaching(row => row.isMarked), turns.reaching(row => row.isMarked, row => row.behind)]
    for (const id of ids) {
      const told = `seed ${seed}, ${id}`
      const before = upTo(rows, id)
      const isNear = before.some(row => row.isMarked)
      const isFar = before.length > 0 && chain(rows, id).some(one => !upTo(rows, one).length || upTo(rows, one).some(row => row.isMarked))
      assert.equal(turns.has(id), rows.some(row => row.id === id), told)
      assert.deepEqual(turns.upTo(id), before, told)
      assert.equal(near.has(id), isNear, told)
      assert.equal(far.has(id), isFar, told)
      seen[isNear ? 'closed' : 'open']++
      if (isFar && !isNear) seen['only through another chat']++
      const asked = rows.find(row => row.id === id)
      if (asked && !isNear && rows.some(row => row.isMarked && row.session_id === asked.session_id && Number(row.n) <= Number(asked.n))) seen['only without a turn']++
    }
  }
  for (const [name, count] of Object.entries(seen)) assert.ok(count > 500, `${name}: ${count}`)
})

test('the work grows with the runs and not with their square, in many short chats and in one long one', () => {
  for (const chats of [1, 500]) {
    let looked = 0
    const rows = Array.from({ length: 5_000 }, (_, at) => ({
      id: `run_${at}` as RunId, session_id: `ses-${at % chats}`, without: [], behind: at ? [`run_${at - 1}`] : [],
      get n() {
        looked++
        return String(at + 1)
      },
    }))
    const reached = turnsBefore(rows).reaching(({ session_id: chat, behind }) => chat === 'ses-0' && behind[0] === 'run_2499', ({ behind }) => behind)
    assert.equal(reached.size, 2_500)
    assert.ok(looked < rows.length * 100, `${chats} chats: ${looked} looks`)
  }
})

test('a chat may hear from one that started later', () => {
  let looked = 0
  const rows = Array.from({ length: 500 }, (_, at) => ({
    id: `run_${at}` as RunId, session_id: `ses-${at}`, without: [], behind: at < 499 ? [`run_${at + 1}`] : [], n: String(at + 1),
  }))
  const reached = turnsBefore(rows).reaching(row => row.id === 'run_499', row => {
    looked++
    return row.behind
  })
  assert.equal(reached.size, 500)
  assert.ok(looked < rows.length * 100, `${looked} looks`)
})
