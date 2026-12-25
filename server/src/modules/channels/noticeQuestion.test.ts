import assert from 'node:assert/strict'
import { test } from 'node:test'
import { atWork } from './testing/working.ts'

const LINES = { fails: 'See what went wrong', asks: 'Answer Legan' } as const

for (const how of ['fails', 'asks'] as const) {
  test(`“Why did it stop?” after a notice is asked with the work that notice was about: it ${how}`, async t => {
    const { s, accountId, computer, begins, claimed, drain, write, notices } = await atWork(t, { thread: 'on' })
    await s.records.mutate(accountId, 'browser', [{ mutationId: 'second', collection: 'issues', id: 'ABC-13', op: 'put', data: { title: 'Office lease', status: 'todo', team: null, priority: 'none', assignee: null, creator: null, labels: [] } }])
    const stops = async (issueId: string) => {
      await begins({ issueId, sessionId: `ses-${issueId}` })
      const run = await claimed()
      await (how === 'fails' ? computer.fail(run, 'The disk is full.') : computer.ask(run, 'Which year?'))
      await drain()
    }
    await stops('ABC-12')
    await stops('ABC-13')
    assert.deepEqual((await notices()).map(notice => notice.itemId), ['ABC-12', 'ABC-13'])

    await write('Why did it stop?')
    s.platform.clock.advance(1000)
    await s.conversation.look()
    const turn = await claimed()
    assert.equal(turn.mode, 'chat')
    const [earlier = '', now = ''] = turn.prompt.slice(turn.prompt.indexOf('Now, as of')).split('Answer these now.')
    assert.match(now, /Why did it stop\?/)
    for (const work of ['ABC-12 Client memo', 'ABC-13 Office lease']) assert.ok(earlier.includes(`- ${work}: ${LINES[how]}`), earlier)
    assert.deepEqual(earlier.match(/^ABC-\d+ \| \S+ \| .*$/gm), ['ABC-12 | todo | Client memo', 'ABC-13 | todo | Office lease'], 'the work of the newest notice stands last')
  })
}
