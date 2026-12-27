import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createDriver } from './driver.mjs'
import { parseStep } from './steps.mjs'

async function controlThat(answers) {
  const asked = []
  const server = createServer((req, res) => {
    let text = ''
    req.on('data', chunk => (text += chunk))
    req.on('end', () => {
      asked.push({ route: `${req.method} ${req.url}`, body: text ? JSON.parse(text) : null })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(answers.length > 1 ? answers.shift() : answers[0]))
    })
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  return { asked, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(done => server.close(done)) }
}

const driverOn = (control, page) => createDriver({ page, site: 'http://localhost', dir: '.', downloads: null, account: { email: 'owner@verify-legan.test' }, control: control.url, live: false, saveAccount: () => {} })

test('email-reply waits until Legan sent the task email, then replies once', async () => {
  const replied = { status: 200, subject: 'Re: Q1 cold brew note', body: { status: 'continued' } }
  const control = await controlThat([{ waiting: true }, { waiting: true }, replied])
  let sleeps = 0
  const driver = driverOn(control, { sleep: async () => void (sleeps += 1) })
  const result = await driver.run(parseStep('email-reply Plan for 120 cups a day.'))
  await control.close()
  assert.equal(result.picked, 'replied to "Re: Q1 cold brew note"')
  assert.equal(result.result, 'continued')
  assert.equal(sleeps, 2)
  assert.deepEqual(control.asked.map(call => call.route), ['POST /email/reply', 'POST /email/reply', 'POST /email/reply'])
  assert.deepEqual(control.asked[0].body, { from: 'owner@verify-legan.test', text: 'Plan for 120 cups a day.' })
})

test('email-reply gives up after 30 seconds and names the mail it waited for', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const control = await controlThat([{ waiting: true }])
  const driver = driverOn(control, { sleep: async () => t.mock.timers.tick(5000) })
  await assert.rejects(driver.run(parseStep('email-reply Yes')), /timed out after 30000 ms waiting for a task email from Legan to owner@verify-legan\.test/)
  await control.close()
  assert.equal(control.asked.length, 8)
})

test('email-reply still fails at once on any other answer of the stack', async () => {
  const control = await controlThat([{ error: 'the stack is going down' }])
  const driver = driverOn(control, { sleep: async () => {} })
  await assert.rejects(driver.run(parseStep('email-reply Yes')), /the stack is going down/)
  await control.close()
  assert.equal(control.asked.length, 1)
})

test('telegram-sent no and once count what the bot sent so far, and don’t wait', async t => {
  const control = await controlThat([{ sent: [{ method: 'sendMessage', text: 'Stopped:\n• VER-2' }, { method: 'sendMessage', text: 'Remembered.' }] }])
  t.after(() => control.close())
  const driver = driverOn(control, { sleep: async () => assert.fail('it waited') })
  assert.equal((await driver.run(parseStep('telegram-sent once Stopped:'))).picked, '1 of 2 messages hold it')
  assert.equal((await driver.run(parseStep('telegram-sent no was stopped.'))).picked, '0 of 2 messages hold it')
  await assert.rejects(driver.run(parseStep('telegram-sent no Stopped:')), /sent 1 messages holding "Stopped:", not 0/)
  await assert.rejects(driver.run(parseStep('telegram-sent once was stopped.')), /sent 0 messages holding "was stopped\.", not 1/)
})
