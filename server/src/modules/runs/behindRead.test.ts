import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, FileId, Queryable, RunId } from '../../platform/index.ts'
import { behindRead, withQuoted } from './carried.ts'
import { setStarter } from './testing/kept.ts'
import { bench } from './testing/router.ts'

const s = await bench()
const { db } = s.platform
const me = s.person.accountId

async function chat(sessionId: string, turns: number) {
  const ids: RunId[] = []
  const files: FileId[] = []
  for (let i = 0; i < turns; i++) {
    const name = `${sessionId}-${i}.txt`
    const file = (await s.files.put(me, { name, body: Buffer.from(name), source: 'upload' })).id
    const { id } = await s.start({ sessionId, message: name, inputs: [{ fileId: file, path: `inputs/${name}` }] })
    await s.runs.stop(me, id)
    ids.push(id)
    files.push(file)
  }
  return { ids, files }
}

const leaveOut = (id: RunId, ...left: RunId[]) => db.query('update runs_runs set without = $2 where id = $1', [id, left])
const filesOf = async (...lists: RunId[][]) => (await behindRead(db, me, lists)).map(({ files }) => files.toSorted())

test('a turn that was read stands for the turns before it, and not for later ones, in each chat of its own', async () => {
  const [one, two] = [await chat('ses-one', 3), await chat('ses-two', 2)]
  assert.deepEqual(await filesOf([one.ids[1]!], [one.ids[0]!, two.ids[1]!], []), [one.files.slice(0, 2).toSorted(), [one.files[0]!, ...two.files].toSorted(), []])
})

test('the files of a turn that the read turn had left out do not count, until a turn that had it is read too', async () => {
  const { ids: [first, second, third], files } = await chat('ses-left', 3)
  await leaveOut(third!, first!)
  assert.deepEqual(await filesOf([third!], [second!, third!], [first!, third!]), [files.slice(1).toSorted(), files.toSorted(), files.toSorted()])
})

test('a turn that only the earlier of two read turns had left out counts', async () => {
  const { ids: [first, second, third], files } = await chat('ses-had', 3)
  await leaveOut(second!, first!)
  assert.deepEqual(await filesOf([second!], [second!, third!]), [[files[1]!], files.toSorted()])
})

test('one query finds what stands behind many read turns', async () => {
  const { ids } = await chat('ses-many', 4)
  let asked = 0
  const counted: Queryable = { query(sql, params) { asked++; return db.query(sql, params) } }
  await behindRead(counted, me, [ids, ids.slice(0, 2)])
  assert.equal(asked, 1)
  await behindRead(counted, me, [[], []])
  assert.equal(asked, 1)
})

test('a message takes over the turns that it quotes from other chats of its person, and no other', async () => {
  const [{ ids: [own] }, { ids: [other, colleague, build] }] = [await chat('ses-here', 1), await chat('ses-there', 3)]
  await setStarter(db, me, 'acct_colleague' as AccountId, { id: colleague! })
  await db.query("update runs_runs set turn = 'tests', mode = 'chat', web = false, message = '', prompt = '', state = 'running', ended_at = null where id = $1", [build])
  const taken = async (quote: readonly { run: string | null; carried?: true; wrote?: { by: 'legan' } }[]) => (await withQuoted(db, me, { sessionId: 'ses-here', startedBy: me, quote, carries: [own!] })).carries
  assert.deepEqual(await taken([own!, other!, colleague!, build!, 'run_none', null].map(run => ({ run }))), [own, other])
  assert.deepEqual(await taken([{ run: other!, carried: true }, { run: other!, wrote: { by: 'legan' } }]), [own])
})
