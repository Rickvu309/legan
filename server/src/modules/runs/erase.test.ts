import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { startModules, type ModuleHandle, type Platform } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform, waitFor } from '../../platform/testing/index.ts'
import { claimedRun, MODULES, setup } from './testing/setup.ts'

const field = (name: string, value: string) => `--b\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`

test('the erase locks the runs of the account first, then deletes events, artifacts and runs, so an upload that ends in between leaves no artifact', async t => {
  const s = await setup()
  const { accountId, token, spec } = await claimedRun(s)
  const { promise: rest, resolve: send } = Promise.withResolvers<string>()
  const { promise: half, resolve: halfway } = Promise.withResolvers<void>()
  const parts = [
    () => Promise.resolve(`${field('leaseToken', spec.leaseToken)}${field('path', 'letter.txt')}--b\r\nContent-Disposition: form-data; name="file"; filename="letter.txt"\r\nContent-Type: text/plain\r\n\r\nhalf `),
    () => {
      halfway()
      return waitFor('the erase to release the second half of the artifact', rest)
    },
  ]
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = parts.shift()
      if (!part) return controller.close()
      controller.enqueue(new TextEncoder().encode(await part()))
    },
  }, { highWaterMark: 0 })
  const uploading = s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'multipart/form-data; boundary=b' }, body, duplex: 'half' } as RequestInit)
  t.after(() => send(''))
  await waitFor('the artifact upload to ask for its second half', half, { during: Promise.resolve(uploading), seen: () => `${parts.length} parts left` })
  await sleep(200)

  const own = await testPlatform({ database: s.platform.database, start: s.platform.clock.now() })
  t.after(() => own.close())
  const handles: ModuleHandle[] = startModules(MODULES, own)
  const platform = { db: own.db, log: own.log, files: s.platform.files }
  let sent = false
  const order: string[] = []
  const db: Platform['db'] = {
    ...own.db,
    tx: work => own.db.tx(tx => work({
      ...tx,
      async query(sql: string, params?: readonly unknown[]) {
        const step = /(from|update) (runs_(?:runs|events|artifacts)) where/.exec(sql.replace(/run_id in .*/, ''))
        if (step?.[2] && !/count\(/.test(sql)) order.push(`${sql.includes('for update') ? 'lock' : 'delete'} ${step[2]}`)
        if (!sent && sql.includes('delete from runs_runs')) {
          sent = true
          send('done\r\n--b--\r\n')
          await Promise.race([uploading, sleep(1500)])
        }
        return tx.query(sql, params)
      },
    } as typeof tx)),
  }
  await eraseAccount({ ...platform, db }, handles, accountId, { settleMs: 0, stopMs: 0 })
  assert.equal(sent, true)
  assert.equal(order[0], 'lock runs_runs')
  assert.equal(order.filter(step => step.startsWith('delete')).at(-1), 'delete runs_runs')
  assert.equal((await waitFor('the artifact upload to finish after the erase', Promise.resolve(uploading))).status, 404)
  assert.deepEqual((await s.platform.db.query('select path from runs_artifacts')).rows, [])
  assert.deepEqual(await countAccount(platform, handles, accountId), { rows: {}, rawMails: 0 }, 'the uploaded file went too')
})
